"""Fill the existing dial markup with the release's validated forecasts before serving it."""
from datetime import date
from html import escape
import json
import math
import re

FILES = {
    'inflation-3-barometer': 'barometer-quarter.json',
    'inflation-12-barometer': 'barometer-year.json',
    'activity-barometer': 'activity-barometer.json',
    'gdp-forecast-barometer': 'gdp-forecast.json',
    'gdp-year-forecast-barometer': 'gdp-year-forecast.json',
    'employment-barometer': 'employment-barometer.json',
    'wage-barometer': 'wage-barometer.json',
    'tightness-barometer': 'tightness-barometer.json',
}

def month(value):
    return date.fromisoformat(value[:7]+'-01').strftime('%b %Y')

def render(html, output):
    for root, filename in FILES.items():
        pattern = r'(<section id="'+re.escape(root)+r'".*?</section>)'
        if not re.search(pattern, html, re.S):
            continue
        record = json.loads((output/filename).read_text(encoding='utf-8'))
        value = record['history'][-1]['value']
        angle = math.pi * (1-record['position'])
        if not math.isfinite(value) or not 0 <= record['position'] <= 1:
            raise ValueError('Invalid first-paint forecast: '+filename)
        employment = root == 'employment-barometer'
        tightness = root == 'tightness-barometer'
        wage = root == 'wage-barometer'
        inflation = root.startswith('inflation-')
        if inflation:
            year, number = map(int,record['as_of'].split('-'))
            start = date(year+number//12, number%12+1, 1).isoformat()
            period = month(start)+' – '+month(record['target_end'])
            reference = '2% target'
        else:
            period = record.get('target_quarter') or record['target_period']
            period = (month(period) if employment or tightness else period.replace('Q',' Q')+
                      (' · 4-quarter growth' if root=='gdp-year-forecast-barometer' else ' · annualized'))
            reference = (f"{math.floor(record['benchmark']+.5):,}k estimated breakeven" if employment else
                         'V/U = 1' if tightness else
                         f"{record['benchmark']:.1f}% "+('nominal wage target' if wage else 'potential growth'))
        reading = ((('+' if value>0 else '')+f'{math.floor(value+.5):,}k') if employment else f'{value:.2f}'+(' V/U' if tightness else '%'))
        def fill(match):
            section = match[0]
            for class_name, text in [('barometer-period',period),('barometer-reference',reference),('barometer-reading',reading)]:
                section = re.sub(r'(<(?:span|p|strong) class="'+class_name+r'"[^>]*>).*?(</(?:span|p|strong)>)',
                                 lambda m:m[1]+escape(text)+m[2],section,count=1,flags=re.S)
            section = re.sub(r'(<line class="barometer-needle"[^>]*x2=")[^"]*(" y2=")[^"]*',
                             lambda m:m[1]+f'{240+166*math.cos(angle):.3f}'+m[2]+f'{207-166*math.sin(angle):.3f}',section)
            section = re.sub(r'(<p class="note barometer-status"[^>]*)(>)',lambda m:m[1]+('' if re.search(r'\bhidden\b',m[1]) else ' hidden')+m[2],section,count=1)
            section = section.replace('class="barometer-instrument" hidden','class="barometer-instrument"')
            section = section.replace('class="barometer-history" hidden','class="barometer-history"')
            return section
        html = re.sub(pattern, fill, html, count=1, flags=re.S)
    if 'id="heatmap-period"' in html:
        prefix = 'spending-' if 'data-dashboard="spending"' in html else 'labor-' if 'data-dashboard="labor"' in html else ''
        snapshot = json.loads((output/(prefix+'data.json')).read_text(encoding='utf-8'))
        dates = (snapshot.get('nativeDates') or snapshot['dates'])[-12:]
        html = html.replace('id="heatmap-period"></span>', 'id="heatmap-period">'+month(dates[0])+' – '+month(dates[-1])+'</span>')
    return html
