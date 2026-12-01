"""Render a sharing card from the exact staged data, without external requests."""
from datetime import datetime
from hashlib import sha256
from io import BytesIO
import json
import math
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

BASE_URL = 'https://adamshap.github.io/pce-inflation-dashboard/'
TITLE = 'Inflation Dashboard'
DESCRIPTION = 'Compare inflation measures and expectations across consumer, producer, and import prices.'


def preview_png(content, font_path, *, series_id="headline", title=TITLE, description=DESCRIPTION, rate='year', rate_label='Year-over-year (%)', provider='BEA'):
    series = next(s for s in content['series'] if s['id'] == series_id)
    through = series['through']
    end = content['dates'].index(through)
    start = max(0, end - 120)
    dates = content['dates'][start:end + 1]
    values = series['rates'][rate][start:end + 1]
    valid = [v for v in values if v is not None and math.isfinite(v)]
    if len(valid) < 12 or values[-1] is None:
        raise ValueError('Sharing card needs a populated headline PCE history')
    scale = 2
    image = Image.new('RGB', (1200 * scale, 630 * scale), 'white')
    draw = ImageDraw.Draw(image)
    fonts = {}

    def font(size):
        if size not in fonts:
            fonts[size] = ImageFont.truetype(str(font_path), size * scale)
        return fonts[size]

    def label(x, y, value, size, fill='#243640', anchor='la'):
        draw.text((x * scale, y * scale), value, font=font(size), fill=fill, anchor=anchor)

    label(48, 27, title, 44)
    label(48, 86, description, 21, '#60727d')
    label(68, 145, series['name'] + ' · '+rate_label, 20, '#60727d')
    label(1152, 145, 'Source: '+provider, 18, '#60727d', 'ra')
    left, top, right, bottom = 68, 188, 1152, 512
    low = min(0, math.floor(min(valid) / 2) * 2)
    high = max(2, math.ceil(max(valid) / 2) * 2)

    def xy(i, value):
        return ((left + i / (len(dates) - 1) * (right - left)) * scale,
                (bottom - (value - low) / (high - low) * (bottom - top)) * scale)

    for value in range(low, high + 1, 2):
        y = xy(0, value)[1]
        draw.line([(left * scale, y), (right * scale, y)], fill='#e8edf0', width=scale)
        label(left - 12, y / scale, str(value), 17, '#60727d', 'rm')
    points = []
    for i, value in enumerate(values):
        if value is None or not math.isfinite(value):
            if len(points) > 1:
                draw.line(points, fill='#174f7c', width=3 * scale, joint='curve')
            points = []
        else:
            points.append(xy(i, value))
    if len(points) > 1:
        draw.line(points, fill='#174f7c', width=3 * scale, joint='curve')
    for i in (0, 30, 60, 90, len(dates) - 1):
        if i >= len(dates):
            continue
        value = datetime.strptime(dates[i], '%Y-%m').strftime('%b %Y')
        anchor = 'la' if i == 0 else 'ra' if i == len(dates) - 1 else 'ma'
        label(xy(i, 0)[0] / scale, bottom + 13, value, 17, '#60727d', anchor)
    label(48, 577, 'Adam Hale Shapiro', 22)
    date_label = datetime.strptime(through, '%Y-%m').strftime('%B %Y')
    label(1152, 580, 'Data through ' + date_label, 20, '#60727d', 'ra')
    image = image.resize((1200, 630), Image.Resampling.LANCZOS)
    out = BytesIO()
    image.save(out, format='PNG', optimize=True)
    return out.getvalue(), through


def generate(site):
    site = Path(site)
    content = json.loads((site / 'data.json').read_text(encoding='utf-8'))
    png, through = preview_png(content, site / 'assets/source-sans-3-preview.ttf')
    version = sha256(png).hexdigest()[:20]
    filename = 'preview-' + version + '.png'
    (site / filename).write_bytes(png)
    (site / 'preview.png').write_bytes(png)
    (site / 'preview-release.json').write_text(json.dumps({
        'data_version': json.loads((site / 'manifest.json').read_text())['version'],
        'data_through': through, 'image': filename, 'width': 1200, 'height': 630,
        'series': ['Headline PCE'], 'rate': 'Year-over-year',
    }) + '\n', encoding='utf-8')
    return BASE_URL + filename


def generate_spending(site):
    site=Path(site)
    content=json.loads((site/'spending-data.json').read_text(encoding='utf8'))
    png,through=preview_png(content,site/'assets/source-sans-3-preview.ttf',series_id='real_pce',title='Real activity dashboard',description='Households, business investment, government, foreign trade and sentiment.')
    filename='spending-preview-'+sha256(png).hexdigest()[:20]+'.png'
    (site/filename).write_bytes(png)
    (site/'spending-preview.png').write_bytes(png)
    (site/'spending-preview-release.json').write_text(json.dumps({'data_version':json.loads((site/'spending-manifest.json').read_text())['version'],'data_through':through,'image':filename,'width':1200,'height':630,'series':[next(s['name'] for s in content['series'] if s['id']=='real_pce')],'rate':'Year-over-year'})+'\n',encoding='utf8')
    return BASE_URL+filename

def generate_labor(site):
    site=Path(site);content=json.loads((site/'labor-data.json').read_text(encoding='utf8'))
    png,through=preview_png(content,site/'assets/source-sans-3-preview.ttf',series_id='unrate',title='Labor market dashboard',description='Wages, employment, unemployment, vacancies, labor flows and shortages.',rate='reported',rate_label='Percent',provider='BLS')
    filename='labor-preview-'+sha256(png).hexdigest()[:20]+'.png'
    (site/filename).write_bytes(png);(site/'labor-preview.png').write_bytes(png)
    (site/'labor-preview-release.json').write_text(json.dumps(dict(data_version=json.loads((site/'labor-manifest.json').read_text())['version'],data_through=through,image=filename,width=1200,height=630,series=['Unemployment Rate'],rate='Published percent'))+'\n',encoding='utf8')
    return BASE_URL+filename
