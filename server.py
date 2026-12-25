"""Local demo server. No cloud requests unless a user requests a model briefing."""
import csv
import io
import json
import os
import re
import time
import urllib.request
from pathlib import Path
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.getenv('BI_PORT', '18761'))
ROOT = Path(__file__).resolve().parent


def sales(raw, kind):
    if kind == 'xlsx':
        from openpyxl import load_workbook
        book = load_workbook(io.BytesIO(raw), read_only=True, data_only=True)
        sheet = book.active.values
        columns = next(sheet)
        records = (dict(zip(columns, row)) for row in sheet)
    else:
        records = csv.DictReader(io.StringIO(raw.decode('utf-8-sig')))
    regions = {}
    stamps = set()
    for row in records:
        name = str(row['region'] or '').strip()
        date = row['date']
        stamps.add(str(row.get('last_sync') or ''))
        item = {'date': str(date)[:10]}
        for field in ['gross_sales', 'returns', 'discounts', 'cogs', 'freight', 'budget_weight']:
            if row.get(field) not in (None, ''):
                item[field] = float(row[field])
        regions.setdefault(name, {'daily_aggregates': []})['daily_aggregates'].append(item)
    if not regions or len(stamps) != 1:
        raise ValueError()
    return {'regions': regions, 'dataset_metadata': {'last_sync': stamps.pop()}}


def brief(payload):
    key = os.environ['GEMINI_API_KEY']
    model = os.environ['GEMINI_MODEL']
    if not re.fullmatch('[a-zA-Z0-9._-]+', model):
        raise ValueError()
    prompt = ('Order the following facts by relevance to the given role. Return only a JSON array '
              'containing every zero-based fact index exactly once. Input: ' + json.dumps(payload))
    body = {'contents': [{'parts': [{'text': prompt}]}],
            'generationConfig': {'responseMimeType': 'application/json'}}
    start = time.perf_counter()
    req = urllib.request.Request('https://generativelanguage.googleapis.com/v1beta/models/'
                                 + model + ':generateContent', json.dumps(body).encode(),
                                 {'Content-Type': 'application/json', 'x-goog-api-key': key})
    with urllib.request.urlopen(req, timeout=20) as response:
        result = json.load(response)
    order = json.loads(result['candidates'][0]['content']['parts'][0]['text'])
    usage = result.get('usageMetadata', {})
    tokens, inputs = usage.get('totalTokenCount'), usage.get('promptTokenCount')
    cost = None
    if tokens is not None and inputs is not None and all(k in os.environ for k in ['INPUT_USD_M', 'OUTPUT_USD_M']):
        cost = (inputs * float(os.environ['INPUT_USD_M']) +
                (tokens - inputs) * float(os.environ['OUTPUT_USD_M'])) / 1e6
    return dict(order=order, model=model, tokens=tokens, cost=cost,
                ms=round((time.perf_counter()-start)*1000))


class Handler(SimpleHTTPRequestHandler):
    def send_head(self):
        if not re.fullmatch(r'/(index\.html|(?:css|js|engine|contracts|data)/[\w-]+\.(?:js|css|json))?', self.path.split('?')[0]):
            self.send_error(404)
            return
        return super().send_head()

    def do_POST(self):
        host = self.headers.get('Host')
        if host not in (f'127.0.0.1:{PORT}', f'localhost:{PORT}') or self.headers.get('Origin') != 'http://' + host:
            return self.send_error(403)
        size = int(self.headers.get('Content-Length', 0))
        if not 0 < size <= 5000000:
            return self.send_error(413)
        raw = self.rfile.read(size)
        try:
            if self.path == '/brief':
                result = brief(json.loads(raw))
            elif self.path in ('/sales/csv', '/sales/xlsx'):
                result = sales(raw, self.path.split('/')[-1])
            else:
                return self.send_error(404)
            output = json.dumps(result, allow_nan=False).encode()
        except Exception:
            return self.send_error(503 if self.path == '/brief' else 400)
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.end_headers()
        self.wfile.write(output)


if __name__ == '__main__':
    os.chdir(ROOT)
    print(f'Open http://127.0.0.1:{PORT}')
    ThreadingHTTPServer(('127.0.0.1', PORT), Handler).serve_forever()
