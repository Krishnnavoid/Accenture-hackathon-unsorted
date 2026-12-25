"""Run from the repository root with Playwright, Chrome and openpyxl."""
import io, os, subprocess, sys, time
from playwright.sync_api import sync_playwright
import openpyxl

os.environ['BI_PORT']='18762'
process = subprocess.Popen([sys.executable, 'server.py'], env={k:v for k,v in os.environ.items() if not k.startswith('GEMINI_')})
try:
    time.sleep(.8)
    assert process.poll() is None
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True)
        p = browser.new_page()
        p.set_default_timeout(4000)
        errors = []
        p.on('pageerror', lambda e: errors.append(str(e)))
        p.route('https://**/*',lambda route:route.abort())
        p.goto('http://127.0.0.1:18762')
        print(p.title(),errors)
        p.click('#btn-use-sample')
        p.wait_for_selector('#kpi-grid article')
        print(p.inner_text('#kpi-grid'),errors)
        p.fill('#slider0','50')
        assert '$0' not in p.inner_text('#prediction')
        p.click('#btn-persona-analyst')
        p.click('#chip-scenario-4')
        assert p.locator('#kpi-grid article').count()==2
        p.click('#chatbot-fab')
        p.fill('#chatbot-input','margin')
        p.click('#chatbot-send')
        assert 'Unavailable' in p.inner_text('#chatbot-messages')
        p.click('#chatbot-close')
        p.click('#chip-scenario-2')
        assert 'active' in p.get_attribute('#btn-persona-analyst','class')
        assert '84' in p.inner_text('#narrative-content')
        p.click('[data-save="0"]')
        p.click('#btn-open-feedback')
        assert 'Approved' in p.inner_text('#records')
        p.click('dialog button')
        p.click('#chip-scenario-3')
        assert '28.33' in p.inner_text('#narrative-content')
        with p.expect_download() as d:
            p.click('#export')
        assert '28.33' in d.value.path().read_text(encoding='utf8')
        p.click('#brief')
        p.wait_for_selector('text=Local fallback',state='attached')
        p.set_viewport_size(dict(width=390,height=844))
        print('mobile width',p.evaluate('document.documentElement.scrollWidth'),p.evaluate('Array.from(document.querySelectorAll("body *")).filter(e=>e.getBoundingClientRect().right>392).map(e=>e.className).slice(0,12)'))
        assert p.evaluate('document.documentElement.scrollWidth') <= 390
        p.set_viewport_size(dict(width=1280,height=840))
        p.reload()
        p.check('#alternative')
        p.click('#btn-use-sample')
        p.click('#chip-scenario-2')
        assert 'Counts agree' in p.inner_text('#narrative-content')
        p.click('#chip-scenario-1')
        p.select_option('#region','WEST')
        p.fill('#start','2026-08-21')
        p.locator('#start').dispatch_event('change')
        assert '$166,000' in p.inner_text('#kpi-grid')
        for ext in ['json','csv','xlsx']:
            p.reload()
            for name,path in [('contract','contracts/semantic_contract.json'),('crm','data/crm_marketing_monthly.json'),('erp','data/erp_inventory_weekly.json')]:
                p.set_input_files('#upload-'+name,path)
            if ext=='json':
                p.set_input_files('#upload-pos','data/pos_sales_daily.json')
            else:
                csv='region,date,gross_sales,returns,discounts,cogs,freight,budget_weight\nWEST,2026-08-20,120,10,10,75,5,1'
                buf=io.BytesIO()
                book=openpyxl.Workbook()
                for row in csv.splitlines():
                    book.active.append(row.split(','))
                book.save(buf)
                p.set_input_files('#upload-pos',dict(name='sales.'+ext,mimeType='application/octet-stream',buffer=csv.encode() if ext=='csv' else buf.getvalue()))
            p.click('#btn-ingest-data')
            p.wait_for_selector('#kpi-grid article')
            if ext!='json':
                assert '25%' in p.inner_text('#kpi-grid')
        assert not errors,errors
        browser.close()
        print('Browser tests passed')
finally:
    process.terminate()
    process.wait()
