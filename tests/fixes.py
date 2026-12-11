"""
2026-12-11 驗收問題修正的重測（T025–T029）
執行：先在專案根目錄啟動 `python3 -m http.server 8765`，再執行 `python3 tests/fixes.py`
"""
import asyncio, json, os
from playwright.async_api import async_playwright

BASE = os.environ.get('BASE', 'http://localhost:8765/')
TODAY = '2026-12-04'
Q = f'?mock=1&today={TODAY}'
results = []

def record(tid, name, ok, note=''):
    results.append(ok)
    print(('PASS ' if ok else 'FAIL ') + f'{tid} {name}' + (f' — {note}' if note else ''), flush=True)

async def wait_waiting_done(pg, timeout=40000):
    await pg.wait_for_timeout(200)
    await pg.wait_for_function("!document.querySelector('[data-waiting]')", timeout=timeout)
    await pg.wait_for_timeout(300)

async def fill_subject(pg, idx, name, date, chapters, feel='normal'):
    card = pg.locator('[data-subject-card]').nth(idx)
    await card.locator('input[id$="-name"]').fill(name)
    await card.locator('input[type=date]').fill(date)
    for c in chapters:
        await card.locator('input[id$="-ch"]').fill(c)
        await card.locator('input[id$="-ch"]').press('Enter')
    await card.locator(f'[data-feel="{feel}"]').click()

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        ctx = await browser.new_context(viewport={'width': 1440, 'height': 950}, locale='zh-TW')
        await ctx.route('**/fonts.googleapis.com/**', lambda r: r.abort())
        await ctx.route('**/fonts.gstatic.com/**', lambda r: r.abort())
        pg = await ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))

        # 新帳號：完成首次設定
        await pg.goto(BASE + Q + '#/home')
        await pg.click('#login-btn'); await pg.click('[data-account="mock-new"]')
        await pg.wait_for_selector('#ob-done'); await pg.click('#ob-done'); await pg.wait_for_timeout(800)

        # T026 週報沒有資料
        await pg.goto(BASE + Q + '#/report'); await pg.wait_for_selector('#btn-gen-report')
        await pg.click('#btn-gen-report'); await pg.wait_for_selector('.modal h2:has-text("沒有資料")', timeout=10000)
        modal = await pg.locator('.modal').inner_text()
        record('T026', '週報無資料：不顯示「再試一次」與錯誤提示，只有「知道了」',
               '再試一次' not in modal and '你填的資料都還在' not in modal and '知道了' in modal, modal.replace('\n', ' / '))
        await pg.click('.modal .btn-primary'); await pg.wait_for_timeout(300)
        record('T026', '按「知道了」關閉視窗', await pg.locator('[data-waiting]').count() == 0)

        # T027 預覽建議寫回表單
        await pg.goto(BASE + Q + '#/create'); await pg.wait_for_selector('#plan-name')
        await pg.fill('#plan-name', '修正測試')
        await fill_subject(pg, 0, '微積分', '2026-12-13', [f'第 {i} 章' for i in range(1, 11)], 'hard')
        await pg.click('#btn-generate'); await wait_waiting_done(pg)
        low = pg.locator('[data-suggestion="lowerWeight"] button')
        has_low = await low.count() > 0
        if has_low:
            await low.first.click(); await wait_waiting_done(pg)
            cf = json.loads(await pg.evaluate("localStorage.getItem('bhy-cache:createForm')"))
            draft = json.loads(await pg.evaluate("localStorage.getItem('bhy-cache:draft')"))
            await pg.click('a:has-text("回去修改")'); await pg.wait_for_selector('#plan-name')
            pressed = await pg.locator('[data-subject-card] [data-feel][aria-pressed="true"]').first.get_attribute('data-feel')
            record('T027', '選「改評估並重算」後回去修改，表單顯示新評估', cf['subjects'][0]['feel'] == draft['form']['subjects'][0]['feel'] == pressed != 'hard', f'表單={pressed}')
        else:
            record('T027', '出現「改評估」建議', False, '沒有 lowerWeight 建議')

        # 做一份排得下的計畫並採用
        await pg.evaluate("localStorage.removeItem('bhy-cache:createForm'); localStorage.removeItem('bhy-cache:draft')")
        await pg.goto(BASE + Q + '#/create'); await pg.reload(); await pg.wait_for_selector('#plan-name')
        await pg.fill('#plan-name', '修正測試 2')
        await fill_subject(pg, 0, '經濟學', '2026-12-20', ['第 1 章', '第 2 章'])
        await pg.click('#btn-generate'); await wait_waiting_done(pg)
        await pg.click('#btn-adopt'); await pg.wait_for_timeout(1000)
        db = json.loads(await pg.evaluate("localStorage.getItem('bhy-cloud:mock-new')"))
        pid = list(db['plans'].keys())[0]

        # T029 總複習徽章不重複報讀
        await pg.goto(BASE + Q + f'#/plan/{pid}'); await pg.wait_for_selector('.cal')
        await pg.click('button:has-text("清單")'); await pg.wait_for_timeout(300)
        badges = await pg.locator('.badge-review').count()
        hidden = await pg.locator('.badge-review[aria-hidden="true"]').count()
        record('T029', '標題已含「總複習」時徽章對螢幕報讀隱藏', badges > 0 and badges == hidden, f'{hidden}/{badges}')

        # T028 新科目尚未排程
        await pg.click('#btn-subjects')
        await pg.locator('.modal .dashed-btn').click()
        n = await pg.locator('.modal [data-subject-card]').count()
        await fill_subject(pg.locator('.modal'), n - 1, '管理學', '2026-12-22', ['第 1 章'])
        await pg.click('.modal [data-action="save"]'); await pg.wait_for_timeout(700)
        card = await pg.locator('#main, main').first.inner_text()
        record('T028', '新科目 0 項任務時顯示「尚未排程」', await pg.locator('.pace-none', has_text='尚未排程').count() == 1)

        # T025 重排說明與變動一致
        await pg.locator('#replan-banner .btn-dark').click(); await wait_waiting_done(pg)
        page = await pg.locator('main').inner_text()
        adds = await pg.locator('td', has_text='（新增）').count()
        record('T025', '有新增任務時，AI 說明不再寫「目前不需要調整」', adds > 0 and '目前不需要調整' not in page and '加入' in page, f'{adds} 項新增')

        record('NFR', '過程中沒有 JavaScript 錯誤', not errors, '; '.join(errors)[:200])
        await browser.close()
    print(f'\n{sum(results)}/{len(results)} 通過')

asyncio.run(main())
