"""National aggregates from the Quarterly Report on Household Debt and Credit.

Public workbooks only. Attribution and redistribution conditions:
https://www.newyorkfed.org/privacy/termsofuse (Household Debt and Credit Reports).
"""
from contextlib import closing
from datetime import date
from html import unescape
from io import BytesIO
import math
import re
from urllib.parse import urljoin, urlsplit

import openpyxl

from public_sources import fetch


BANK = 'https://www.newyorkfed.org/microeconomics/databank'
FRAME = 'https://www.newyorkfed.org/householdcredit/hhdc-iframe'
SOURCE = 'New York Fed Consumer Credit Panel / Equifax'
REPORT = 'Quarterly Report on Household Debt and Credit'
BALANCE = 'Total Debt Balance and Its Composition'
STATUS = 'Total Balance by Delinquency Status'
STOCK = 'Percent of Balance 90+ Days Delinquent by Loan Type'
EARLY = 'New Delinquent* Balances by Loan Type'
SERIOUS = 'New Seriously Delinquent* Balances by Loan Type'

# The "all" columns of the age tables extend these national rates to 2000.
# The old loan-type flow tables are *amounts*, and the old state tables use
# moving averages. Neither is comparable to the published four-quarter sums.
AGE = {
    'total': 'Transition into Serious Delinquency (90+) by Age',
    'mortgage': 'Transition into Serious Delinquency (90+) for Mortgages by Age',
    'auto': 'Transition into Serious Delinquency (90+) for Auto Loans by Age',
    'credit_card': 'Transition into Serious Delinquency (90+) for Credit Cards by Age',
}

# Loan label, workbook headings (including the archive's MORTAGE), coverage, aliases.
LOANS = {
    'mortgage': ('Mortgage', ('mortgage', 'mortage'),
                 'Includes closed-end home equity loans and excludes HELOCs.',
                 ['mortgage debt', 'home mortgage balances']),
    'heloc': ('HELOC', ('he revolving', 'heloc'),
              'Covers revolving home equity lines of credit.',
              ['heloc debt', 'home equity line of credit balances', 'home equity revolving balances']),
    'auto': ('Auto loan', ('auto loan', 'auto'),
             'Includes auto leases.', ['auto debt', 'auto loan debt', 'car loan balances']),
    'credit_card': ('Credit card', ('credit card', 'cc'),
                    'Includes statement balances paid in full each month.',
                    ['credit card debt', 'credit card balance', 'bankcard balances']),
    'student_loan': ('Student loan', ('student loan',),
                     'Includes government and private education loans.',
                     ['student debt', 'student loan debt', 'student loans outstanding']),
    'other': ('Other household debt', ('other',),
              'Includes retail cards, consumer finance loans and unclassified debt.',
              ['other debt balances', 'other consumer debt']),
    'total': ('Household debt', ('total', 'all'),
              'Covers all reported loan types.',
              ['household debt', 'household debt balances', 'total debt balance']),
}


def _quarter(value):
    """Return quarter starts. The catalog moves these to quarter-end months."""
    if isinstance(value, date):  # The archive uses Excel dates in quarter-end months.
        return date(value.year, (value.month - 1) // 3 * 3 + 1, 1).isoformat()
    match = re.fullmatch(r'(\d{2}|\d{4})\s*:?\s*Q([1-4])', str(value).strip(), re.I)
    if match:
        year, q = map(int, match.groups())
        if len(match[1]) == 2:
            year += 1900 if year == 99 else 2000
        if year:
            return date(year, q * 3 - 2, 1).isoformat()


def _workbooks():
    # The data bank also links older releases. The report iframe has the same
    # links in mixed case, sometimes without the .xlsx extension.
    releases = {}
    archive = None
    report_date = ''
    for page in (BANK, FRAME):
        try:
            html = fetch(page).decode('utf-8', errors='replace')
        except OSError:
            if page == BANK or (releases and archive and max(releases) >= report_date):
                continue
            raise
        for href in re.findall(r'''href\s*=\s*["']([^"']+)["']''', html, re.I):
            url = urljoin(page, unescape(href))
            link = urlsplit(url)
            if link.scheme != 'https' or link.hostname not in (
                    'www.newyorkfed.org', 'newyorkfed.org', 'resources.newyorkfed.org'):
                continue
            name = link.path.rsplit('/', 1)[-1].lower()
            match = re.fullmatch(r'hhd_?c_report_([1-9]\d{3}q[1-4])(?:\.xlsx)?', name)
            if match:
                releases.setdefault(_quarter(match[1]), url)
            elif pdf := re.fullmatch(r'hhdc_([1-9]\d{3}q[1-4])(?:\.pdf)?', name):
                report_date = max(report_date, _quarter(pdf[1]))
            elif name == 'pre2003_data.xlsx' and archive is None:
                archive = url
    # Either index can lag, and a new PDF can precede the matching workbook.
    if releases and archive and max(releases) >= report_date:
        latest = max(releases)
        return latest, releases[latest], archive
    raise ValueError('Missing current New York Fed household debt workbook or archive link')


def _tables(raw, historical=False):
    """Select by table title so page renumbering cannot redirect a series."""
    titles = {BALANCE, STATUS, STOCK}
    if not historical:
        titles.update((EARLY, SERIOUS, *AGE.values()))
    wanted = {title.casefold(): title for title in titles}
    tables = {}
    with closing(openpyxl.load_workbook(BytesIO(raw), read_only=True, data_only=True,
                                        keep_links=False)) as book:
        for sheet in book:
            rows = sheet.iter_rows()
            heading = next(rows, ())
            title = wanted.get(str(heading[0].value).strip().casefold()) if heading else None
            if title:
                if title in tables:
                    raise ValueError(f'Duplicate household debt table: {title}')
                # Excel stores percentage-formatted cells as fractions. Plain
                # numbers already express percentage points, even below one.
                def reading(cell):
                    value = cell.value
                    if (title != BALANCE and type(value) in (int, float)
                            # Only positive readings need scaling. Later sections
                            # format negatives, zero or text.
                            and re.fullmatch(r'0(?:\.0+)?%', (cell.number_format or '').partition(';')[0])):
                        return value * 100
                    return value

                tables[title] = [tuple(reading(cell) for cell in row) for row in rows]
    return tables


def _column(tables, title, labels, first, last, *, historical=False):
    rows = tables[title]
    units = str(rows[0][0]).strip().lower()
    expected = ('trillions', 'trillions of $', 'trillions of dollars') if title == BALANCE else ('percent',)
    if units not in expected:
        raise ValueError(f'Unexpected units for {title}: {units}')
    if historical:
        # Before 2003 dates run across the sheet and products down the left.
        # A revision date above the header can also be an Excel date.
        headers = [i for i, row in enumerate(rows) if {first, last} <= {_quarter(v) for v in row}]
        if len(headers) != 1:
            raise ValueError(f'Expected one quarter header in {title}')
        start = headers[0]
        rows = list(zip(*rows[start:]))
    # Padding varies across sheets. Check every label before the first observation.
    start = next((i for i, row in enumerate(rows)
                  if row and (day := _quarter(row[0])) and first <= day <= last
                  and any(type(value) in (int, float) for value in row[1:])), len(rows))
    matches = [(i, j) for i, row in enumerate(rows[:start]) for j, v in enumerate(row)
               if str(v).strip().lower() in labels]
    if len(matches) != 1:
        raise ValueError(f'Expected one {labels} column in {title}')
    header, col = matches[0]
    points = {}
    for row in rows[header + 1:]:
        day = _quarter(row[0])
        if not day or day < first:
            continue
        value = row[col]
        if day > last:
            # The archive and age tables supply only a slice of their history.
            if not historical and title not in AGE.values() and type(value) in (float, int):
                raise ValueError(f'Observation beyond report quarter in {title} at {day}')
            continue
        if day in points or type(value) not in (float, int) or not math.isfinite(value) or value < 0:
            raise ValueError(f'Invalid or duplicate {labels} observation in {title} at {day}')
        if title == BALANCE:
            value = round(value * 1000, 9)
        elif value > 100:
            raise ValueError(f'Invalid percent in {title} at {day}')
        points[day] = value
    a, b = date.fromisoformat(first), date.fromisoformat(last)
    count = 4 * (b.year - a.year) + (b.month - a.month) // 3 + 1
    if not points or len(points) != count:
        raise ValueError(f'Incomplete {title} for {labels}, expected {first} through {last}')
    return points


def _publish(add, current, archive, latest, key, loan, title):
    label, labels, coverage, aliases = LOANS[loan]
    term = label.lower()
    first = '2003-01-01'
    history = {}
    note = ''
    if title == STATUS:
        labels = ('current',)
    if title in (BALANCE, STOCK, STATUS) and loan != 'student_loan':
        history = _column(archive, title, labels, '1999-01-01', '2002-10-01', historical=True)
        note = ' Chart Genie uses the historical file for 1999–2002.'
        if loan == 'total':
            note += ' Those totals exclude student loans.'
    elif title == SERIOUS and loan in AGE:
        history = _column(current, AGE[loan], ('all',), '2000-01-01', '2002-10-01')
        note = ' Chart Genie uses the 2000–02 all-ages rates, which can exclude borrowers of unknown age.'
    elif title in (EARLY, SERIOUS) and loan == 'student_loan':
        # Reliable student loan reporting starts in 2003. Both national
        # transition tables leave 2003 blank (four prior quarters needed).
        first = '2004-01-01'
    points = history | _column(current, title, labels, first, latest)
    if loan == 'student_loan':
        if title == BALANCE:
            note = ' Reporting delays may understate balances in 2003–04.'
        else:
            note = ' Reporting of missed federal loan payments paused from 2020 Q2 through 2024 Q4.'

    unit, horizon = 'percent', 'Percent'
    if title == BALANCE:
        unit, horizon = 'usd_billions', 'Billions of dollars'
        name = 'Total household debt' if loan == 'total' else f'{label} balances'
        definition = ('U.S. quarter-end balances excluding accounts in bankruptcy. '
                      'Chart Genie converts nominal trillions of dollars to billions.')
    elif title == STATUS:
        name = 'Household debt in any stage of delinquency'
        definition = ('Percent of U.S. household balances delinquent by 30+ days or severely derogatory. '
                      'Chart Genie subtracts the reported current share from 100.')
        points = {day: 100 - value for day, value in points.items()}
        aliases = ['household debt delinquency rate', 'aggregate delinquency rate',
                   'share of household debt delinquent', 'ny fed household debt delinquency rate']
    elif title == STOCK:
        name = f'{label} delinquency rate (90+ days)'
        definition = ('Share of U.S. balances 90+ days past due or severely derogatory, '
                      'including charged-off debt still on credit reports.')
        aliases = [f'{term} serious delinquency rate', f'{term} 90+ days delinquent',
                   f'ny fed {term} ' + ('serious ' if loan == 'total' else '') + 'delinquency rate']
        # Unqualified mortgage and credit card rates already name commercial-bank
        # series. The aggregate headline rate includes earlier delinquencies.
        if loan not in ('mortgage', 'credit_card', 'total'):
            aliases.append(f'{term} delinquency rate')
        if loan == 'auto':
            aliases.append('auto delinquency rate')
    else:
        serious = title == SERIOUS
        days = 90 if serious else 30
        kind = 'serious' if serious else 'early'
        name = f'{label} transition into {kind} delinquency ({days}+ days)'
        denominator = 'less than 90 days past due' if serious else 'current'
        definition = (f'Four-quarter moving sum of quarterly rates. Each rate is newly {days}+ days '
                      f'delinquent U.S. balances as a percent of prior-quarter balances that were {denominator}.')
        aliases = [f'{term} transition to {kind} delinquency', f'{term} transition into {kind} delinquency',
                   f'{term} flow into {kind} delinquency', f'{term} {days}+ day delinquency transition rate']
    add(key, name, key.upper(), SOURCE, unit, horizon, 'Quarterly',
        f'{definition} {coverage}{note} {REPORT}.', aliases, points, url=BANK, group='Household debt and credit')


def collect(add, run):
    """Download once per workbook and validate each series before handing it to the catalog."""
    def refresh():
        latest, report_url, archive_url = _workbooks()
        current = _tables(fetch(report_url))
        archive = {}
        run('hhdebt_archive', lambda: archive.update(_tables(fetch(archive_url), historical=True)))
        for loan in LOANS:
            for title, suffix in ((BALANCE, ''), (STOCK, '_delinquency'),
                                  (EARLY, '_transition_30'), (SERIOUS, '_transition_90'),
                                  (STATUS, '_delinquency_30')):
                if title == STATUS and loan != 'total':
                    continue
                key = f'hhdebt_{loan}{suffix}'
                run(key, lambda: _publish(add, current, archive, latest, key, loan, title))
    run('hhdebt', refresh)
