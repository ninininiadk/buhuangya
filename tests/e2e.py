"""
功能測試（10.1 驗收條件逐條）＋ NFR 抽測
執行：先在專案根目錄啟動 `python3 -m http.server 8765`，再執行 `python3 tests/e2e.py`
需要：pip install playwright && playwright install chromium
"""
import asyncio, json, sys, time, os
from playwright.async_api import async_playwright

BASE = os.environ.get('BASE', 'http://localhost:8765/')
TODAY = '2026-12-04'
Q = f'?mock=1&today={TODAY}'
SHOTS = os.environ.get('SHOTS', 'tests/screenshots')
os.makedirs(SHOTS, exist_ok=True)
results = []

def record(fr, name, ok, note=''):
    results.append((fr, name, ok, note))
    print(('PASS ' if ok else 'FAIL ') + f'{fr} {name}' + (f' — {note}' if note else ''), flush=True)

async def cloud(pg, uid):
    raw = await pg.evaluate(f"localStorage.getItem('bhy-cloud:{uid}')")
    return json.loads(raw) if raw else None

async def all_tasks(db):
    out = []
    for pid, tm in db['tasks'].items():
        for tid, t in tm.items():
            out.append({**t, 'id': tid, 'planId': pid})
    return out

async def login(pg, account, query=Q, path='#/home'):
    await pg.goto(BASE + query + path)
    await pg.click('#login-btn')
    await pg.click(f'[data-account="{account}"]')
    await pg.wait_for_function("!document.querySelector('.landing') && (document.querySelector('.app') || document.querySelector('#ob-done'))", timeout=8000)
    await pg.wait_for_timeout(500)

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

async def no_hscroll(pg):
    return await pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        ctx = await browser.new_context(viewport={'width': 1440, 'height': 950}, locale='zh-TW')
        await ctx.route('**/fonts.googleapis.com/**', lambda r: r.abort())
        await ctx.route('**/fonts.gstatic.com/**', lambda r: r.abort())
        pg = await ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'net::ERR_FAILED' not in m.text else (print(m.text) if 'DBG' in m.text else None))

        # ---------------- FR-01 ----------------
        await pg.goto(BASE + Q + '#/plans')
        await pg.wait_for_timeout(500)
        landing_only = await pg.locator('.landing').count() == 1 and await pg.locator('.app').count() == 0
        record('FR-01', '未登入只看到介紹頁（直接開 #/plans 也一樣）', landing_only)
        await pg.screenshot(path=f'{SHOTS}/01_landing_1440.png')
        # 取消登入 → 顯示錯誤
        await pg.click('#login-btn')
        await pg.keyboard.press('Escape')
        await pg.wait_for_timeout(600)
        err = await pg.locator('.landing .err').inner_text()
        record('FR-01', '登入失敗顯示錯誤訊息', '登入失敗' in err, err)
        await login(pg, 'mock-demo')
        name_ok = '妍萱' in await pg.locator('h1').first.inner_text() and await pg.locator('.sidebar .avatar').count() == 1
        record('FR-01', '登入後進入首頁並顯示名稱與頭像', name_ok)
        await pg.screenshot(path=f'{SHOTS}/02_home_behind_1440.png', full_page=True)

        # ---------------- FR-11 自動結束（開啟時檢查） ----------------
        await pg.wait_for_timeout(800)
        db = await cloud(pg, 'mock-demo')
        mid = [p for p in db['plans'].values() if p['name'] == '期中考計畫'][0]
        record('FR-11', '考試日都已過去的計畫開啟時自動改為已結束', mid['status'] == 'done')

        # ---------------- FR-12 週報自動產生 ----------------
        await pg.wait_for_function("Object.keys(JSON.parse(localStorage.getItem('bhy-cloud:mock-demo')).reports).includes('2026-W48')", timeout=8000)
        await pg.wait_for_timeout(300)
        db = await cloud(pg, 'mock-demo')
        reports = db['reports']
        record('FR-12', '本週第一次開啟自動產生上週週報並存入 reports', '2026-W48' in reports, ','.join(reports))
        banner = await pg.locator('.banner.info').count()
        record('FR-12', '首頁顯示「上週的週報出爐了！」', banner == 1)
        await pg.reload(); await pg.wait_for_timeout(1500)
        db = await cloud(pg, 'mock-demo')
        record('FR-12', '同一週不重複產生（重新整理後仍只有一份）', list(db['reports']).count('2026-W48') == 1 and len(db['reports']) == 2)

        # ---------------- FR-07 今日任務 ----------------
        tasks = await all_tasks(db)
        active_ids = [pid for pid, p in db['plans'].items() if p['status'] == 'active']
        todays = [t for t in tasks if t['date'] == TODAY and t['planId'] in active_ids]
        shown = await pg.locator('#today-list .task').count()
        record('FR-07', '首頁只列出今天的任務', shown == len(todays), f'{shown}/{len(todays)}')

        # ---------------- FR-10 落後狀態 ----------------
        duck = await pg.locator('[data-duck]').get_attribute('data-duck')
        say = await pg.locator('.duck-card .say').inner_text()
        record('FR-10', '有未完成任務 → 不慌鴨冒汗「有點慌…」', duck == 'behind' and '有點慌' in say, say)

        # ---------------- FR-09 落後偵測與重排 ----------------
        overdue_before = [t for t in tasks if not t['done'] and t['date'] < TODAY and t['planId'] in active_ids]
        done_before = {t['id']: t['date'] for t in tasks if t['done']}
        record('FR-09', '昨天有未完成任務 → 首頁出現「幫我重排」', await pg.locator('#btn-resched').count() == 1, f'{len(overdue_before)} 項過期')
        t0 = time.time()
        await pg.click('#btn-resched')
        await wait_waiting_done(pg)
        on_page = await pg.locator('h1', has_text='幫我重排').count() == 1
        rows = await pg.locator('[data-change]').count()
        record('FR-09', '顯示調整前／調整後對照與受影響日子', on_page and rows >= len(overdue_before) and await pg.locator('.hbar').count() >= 1, f'{rows} 列，{time.time()-t0:.1f}s')
        await pg.screenshot(path=f'{SHOTS}/03_reschedule_1440.png', full_page=True)
        await pg.click('#btn-keep')
        await pg.wait_for_timeout(600)
        db2 = await cloud(pg, 'mock-demo')
        same = [(t['id'], t['date']) for t in await all_tasks(db2)] == [(t['id'], t['date']) for t in tasks]
        record('FR-09', '選「保持原樣」→ 任務都不變', same)
        await pg.click('#btn-resched')
        await wait_waiting_done(pg)
        await pg.click('#btn-apply')
        await pg.wait_for_timeout(800)
        db3 = await cloud(pg, 'mock-demo')
        t3 = {t['id']: t for t in await all_tasks(db3)}
        moved_ok = all(t3[o['id']]['date'] >= TODAY and t3[o['id']]['rescheduledCount'] == 1 for o in overdue_before)
        done_ok = all(t3[i]['date'] == d for i, d in done_before.items())
        review_ok = all(t3[t['id']]['date'] == t['date'] for t in tasks if t['type'] == 'review' and t['date'] >= TODAY)
        record('FR-09', '採用後只移動未完成任務（rescheduledCount+1），已完成與總複習不變', moved_ok and done_ok and review_ok)
        duck = await pg.locator('[data-duck]').get_attribute('data-duck')
        record('FR-10', '重排後狀態跟著更新為正常（微笑）', duck == 'normal', duck)

        # ---------------- FR-07 勾選與同步 ----------------
        first = pg.locator('#today-list .task').first
        await first.locator('input[type=checkbox]').check()
        await pg.wait_for_timeout(500)
        record('FR-07', '勾選後立刻顯示完成', 'done' in (await pg.locator('#today-list .task').first.get_attribute('class')))
        pg2 = await ctx.new_page()
        await pg2.goto(BASE + Q + '#/home')
        await pg2.wait_for_selector('#today-list', timeout=5000)
        t_sync = time.time()
        await pg.locator('#today-list .task').nth(1).locator('input[type=checkbox]').check()
        await pg2.wait_for_function("document.querySelectorAll('#today-list .task.done').length >= 2", timeout=5000)
        record('FR-07', '另一個分頁 5 秒內同步（NFR-06）', True, f'{time.time()-t_sync:.2f}s')
        n_today = await pg.locator('#today-list .task').count()
        for i in range(n_today):
            box = pg.locator('#today-list .task').nth(i).locator('input[type=checkbox]')
            if not await box.is_checked():
                await box.check(); await pg.wait_for_timeout(300)
        await pg.wait_for_timeout(400)
        celebrated = await pg.locator('.celebrate').count() == 1
        record('FR-10', '當天任務全部完成 → 鴨子游水動畫', celebrated)
        if celebrated:
            await pg.screenshot(path=f'{SHOTS}/12_celebrate_1440.png')
            await pg.locator('.celebrate').click()
        await pg.reload(); await pg.wait_for_selector('#today-list')
        all_done = await pg.locator('#today-list .task.done').count() == await pg.locator('#today-list .task').count()
        record('FR-07', '重新整理後勾選仍保持', all_done)
        say = await pg.locator('.duck-card .say').inner_text()
        record('FR-10', '當天全部完成 → 「今天也划完了！」', '今天也划完了' in say, say)
        await pg2.close()
        # 取消勾選恢復
        await pg.locator('#today-list .task').first.locator('input').uncheck()
        await pg.wait_for_timeout(400)
        db4 = await cloud(pg, 'mock-demo')
        record('FR-07', '可取消勾選恢復（doneAt 清空）', any(t['date'] == TODAY and not t['done'] and t['doneAt'] is None for t in await all_tasks(db4)))
        await pg.locator('#today-list .task').first.locator('input').check()
        await pg.wait_for_timeout(400)

        # ---------------- FR-10 連續天數 ----------------
        db5 = await cloud(pg, 'mock-demo')
        streak = db5['user']['streak']
        record('FR-10', '連續天數依規則計算並存回使用者資料', streak >= 1 and db5['user']['lastStreakDate'] == TODAY, f'streak={streak}')

        # ---------------- FR-08 月曆 ----------------
        plan_id = [pid for pid, p in db5['plans'].items() if p['name'] == '期末考計畫'][0]
        await pg.goto(BASE + Q + f'#/plan/{plan_id}')
        await pg.wait_for_selector('.cal')
        cnt = await pg.locator('.cal .cell .cnt').count()
        exam = await pg.locator('.cal .ev.exam').count()
        record('FR-08', '月曆每天顯示任務數、考試日有明顯標記', cnt > 5 and exam == 3, f'{cnt} 天有任務、{exam} 個考試標籤')
        target = '2026-12-07'
        await pg.click(f'.cal .cell[data-date="{target}"]')
        await pg.wait_for_timeout(300)
        side = await pg.locator('.side-panel h2').first.inner_text()
        n_side = await pg.locator('.side-panel .side-task').count()
        n_db = len([t for t in await all_tasks(db5) if t['planId'] == plan_id and t['date'] == target])
        record('FR-08', '點日期可看到當天清單', '12/7' in side and n_side == n_db, f'{n_side}/{n_db}')
        await pg.screenshot(path=f'{SHOTS}/04_plan_calendar_1440.png', full_page=True)

        # ---------------- FR-10 超前 ----------------
        future = pg.locator('.side-panel .side-task input[type=checkbox]').first
        await future.check(); await pg.wait_for_timeout(400)
        await pg.goto(BASE + Q + '#/home'); await pg.wait_for_selector('[data-duck]')
        duck = await pg.locator('[data-duck]').get_attribute('data-duck')
        say = await pg.locator('.duck-card .say').inner_text()
        record('FR-10', '提前完成未來任務 → 戴墨鏡「穩穩的鴨！」', duck == 'ahead', say)
        await pg.goto(BASE + Q + f'#/plan/{plan_id}'); await pg.wait_for_selector('.cal')
        await pg.click(f'.cal .cell[data-date="{target}"]')
        await pg.locator('.side-panel .side-task input[type=checkbox]').first.uncheck(); await pg.wait_for_timeout(300)

        # ---------------- FR-08 來得及判斷 ----------------
        await pg.goto(BASE + Q + '#/home'); await pg.wait_for_selector('.countdown')
        tags = await pg.locator('.countdown .pace').all_inner_texts()
        record('FR-08', '考試倒數顯示進度條與來得及標籤', len(tags) == 4 and all(t in ('來得及', '有點趕', '來不及') for t in tags), ','.join(tags))

        # ---------------- FR-06 採用後編輯 ----------------
        await pg.goto(BASE + Q + f'#/plan/{plan_id}'); await pg.wait_for_selector('.cal')
        chip = pg.locator('.cal .ev[draggable=true]', has_text='英文').last
        tid = await chip.get_attribute('data-task')
        src = await chip.evaluate("e => e.closest('.cell').dataset.date")
        dst = '2026-12-12' if src != '2026-12-12' else '2026-12-13'
        await chip.drag_to(pg.locator(f'.cal .cell[data-date="{dst}"]'))
        await pg.wait_for_timeout(500)
        db6 = await cloud(pg, 'mock-demo')
        record('FR-06', '採用後拖曳任務可改日期（寫入資料庫）', db6['tasks'][plan_id][tid]['date'] == dst, f'{src} → {dst}')
        await pg.click('.cal .cell[data-date="2026-12-09"]')
        await pg.locator('.side-panel .dashed-btn').click()
        await pg.fill('#td-title', '統計 練習題')
        await pg.fill('#td-min', '30')
        await pg.click('.modal [data-action="save"]'); await pg.wait_for_timeout(500)
        db6 = await cloud(pg, 'mock-demo')
        manual = [t for t in db6['tasks'][plan_id].values() if t['title'] == '統計 練習題']
        record('FR-06', '手動新增任務 source = manual', len(manual) == 1 and manual[0]['source'] == 'manual')

        # 科目管理：新增科目 → 重新排程剩下的任務
        await pg.click('#btn-subjects')
        await pg.locator('.modal .dashed-btn').click()
        cards = pg.locator('.modal [data-subject-card]')
        n = await cards.count()
        await fill_subject(pg.locator('.modal'), n - 1, '會計學', '2026-12-16', ['第 1 章', '第 2 章', '第 3 章'])
        await pg.click('.modal [data-action="save"]'); await pg.wait_for_timeout(700)
        record('FR-06', '新增科目後出現「重新排程剩下的任務」提示', await pg.locator('#replan-banner').count() == 1)
        done_before = {t['id']: t['date'] for t in await all_tasks(await cloud(pg, 'mock-demo')) if t['done']}
        await pg.locator('#replan-banner .btn-dark').click()
        await wait_waiting_done(pg)
        adds = await pg.locator('td', has_text='（新增）').count()
        record('FR-06', '重排對照列出新科目的任務', adds >= 4, f'{adds} 項新增')
        await pg.click('#btn-apply'); await pg.wait_for_timeout(800)
        db7 = await cloud(pg, 'mock-demo')
        t7 = await all_tasks(db7)
        new_s = [s for s in db7['plans'][plan_id]['subjects'] if s['name'] == '會計學'][0]
        acc = [t for t in t7 if t['planId'] == plan_id and t['subjectId'] == new_s['id']]
        rv = [t for t in acc if t['type'] == 'review']
        done_same = all(any(t['id'] == i and t['date'] == d for t in t7) for i, d in done_before.items())
        record('FR-06', '採用後新增科目任務與考前一天總複習，已完成任務保留', len(acc) == 4 and rv and rv[0]['date'] == '2026-12-15' and done_same)

        # ---------------- FR-14 特定日期例外 ----------------
        ex_day = '2026-12-10'
        await pg.goto(BASE + Q + f'#/plan/{plan_id}'); await pg.wait_for_selector('.cal')
        await pg.click(f'.cal .cell[data-date="{ex_day}"]')
        await pg.select_option('#ex-hours', '0'); await pg.wait_for_timeout(600)
        await pg.click('#btn-replan'); await wait_waiting_done(pg)
        await pg.click('#btn-apply'); await pg.wait_for_timeout(800)
        db8 = await cloud(pg, 'mock-demo')
        left = [t for t in await all_tasks(db8) if t['date'] == ex_day and t['planId'] == plan_id and not t['done']]
        record('FR-14', '某天設為 0 小時 → 重排後該日不排任務', db8['exceptions'].get(ex_day, {}).get('hours') == 0 and not left, f'剩 {len(left)} 項')

        # ---------------- FR-11 計畫列表 ----------------
        await pg.goto(BASE + Q + '#/plans'); await pg.wait_for_selector('.plan-grid')
        act = await pg.locator('.plan-card').count()
        await pg.click('#tab-done'); await pg.wait_for_timeout(200)
        done_cards = await pg.locator('.plan-card').count()
        txt = await pg.locator('.plan-card').first.inner_text()
        record('FR-11', '分「進行中」「已結束」並顯示科目數與完成率', act == 2 and done_cards == 1 and '科' in txt and '%' in txt)
        await pg.screenshot(path=f'{SHOTS}/05_plans_done_1440.png')
        mid_id = [pid for pid, p in db8['plans'].items() if p['name'] == '期中考計畫'][0]
        await pg.goto(BASE + Q + f'#/plan/{mid_id}'); await pg.wait_for_selector('.cal')
        ro = await pg.locator('#btn-subjects').count() == 0 and await pg.locator('.side-panel .dashed-btn').count() == 0 and await pg.locator('.cal .ev[draggable=true]').count() == 0
        record('FR-11', '已結束計畫唯讀', ro)
        await pg.click('#btn-del-plan')
        await pg.click('.modal [data-action="true"]'); await pg.wait_for_timeout(200)
        await pg.click('.modal [data-action="true"]'); await pg.wait_for_timeout(600)
        db9 = await cloud(pg, 'mock-demo')
        record('FR-03', '刪除整份計畫需二次確認，連同任務一起刪除', mid_id not in db9['plans'] and mid_id not in db9['tasks'])

        # ---------------- FR-12 週報頁 ----------------
        await pg.goto(BASE + Q + '#/report'); await pg.wait_for_selector('#report-text')
        ok = await pg.locator('.stat-card').count() == 4 and await pg.locator('.vbars .b').count() == 7 and await pg.locator('.tag-ai').count() >= 1
        record('FR-12', '週報顯示總結、四張數據卡、每日長條圖、AI 建議標籤、歷史週報', ok and await pg.locator('a.side-task').count() == 2)
        await pg.screenshot(path=f'{SHOTS}/06_report_1440.png', full_page=True)

        # ---------------- NFR-01 三種寬度 ----------------
        pages = ['#/home', '#/plans', f'#/plan/{plan_id}', '#/create', '#/settings', '#/report']
        bad = []
        for w, hgt in [(1440, 950), (1024, 900), (375, 812)]:
            await pg.set_viewport_size({'width': w, 'height': hgt})
            for path in pages:
                await pg.goto(BASE + Q + path); await pg.wait_for_timeout(500)
                if not await no_hscroll(pg): bad.append(f'{w}{path}')
                if w != 1440:
                    await pg.screenshot(path=f"{SHOTS}/w{w}_{path.strip('#/').split('/')[0] or 'home'}.png", full_page=True)
            nav_ok = (await pg.locator('.bottomnav').is_visible()) == (w < 1024)
            if not nav_ok: bad.append(f'{w} nav')
        record('NFR-01', '1440／1024／375px 皆無水平捲動；<1024 改底部導覽', not bad, ','.join(bad))
        await pg.set_viewport_size({'width': 1440, 'height': 950})

        # ---------------- FR-01 登出 ----------------
        await pg.goto(BASE + Q + '#/settings'); await pg.wait_for_selector('#btn-logout')
        await pg.click('#btn-logout'); await pg.click('.modal [data-action="true"]'); await pg.wait_for_timeout(600)
        await pg.reload(); await pg.wait_for_timeout(600)
        cache_left = await pg.evaluate("Object.keys(localStorage).filter(k => k.startsWith('bhy-cache:') || k === 'bhy-session').length")
        record('FR-01', '登出後重新整理仍停在登入頁', await pg.locator('.landing').count() == 1)
        record('NFR-04', '登出後清除本機快取', cache_left == 0)

        # ---------------- FR-02 首次設定 ----------------
        await login(pg, 'mock-new')
        record('FR-02', '首次登入顯示設定精靈', await pg.locator('#ob-done').count() == 1)
        await pg.screenshot(path=f'{SHOTS}/07_onboarding_1440.png')
        await pg.fill('#hours-mon', '13')
        await pg.click('#ob-done'); await pg.wait_for_timeout(300)
        record('FR-02', '時數超過 12 → 顯示錯誤不能完成', await pg.locator('#hours-mon[aria-invalid=true]').count() == 1)
        vals = {'mon': '3', 'tue': '2.5', 'wed': '3', 'thu': '2', 'fri': '1.5', 'sat': '5', 'sun': '4'}
        for k, v in vals.items(): await pg.fill(f'#hours-{k}', v)
        await pg.click('[data-mode="interleave"]')
        await pg.click('#ob-done'); await pg.wait_for_timeout(800)
        await pg.reload(); await pg.wait_for_timeout(800)
        await pg.goto(BASE + Q + '#/settings'); await pg.wait_for_selector('#hours-mon')
        got = {k: await pg.input_value(f'#hours-{k}') for k in vals}
        record('FR-02', '設定週一到週日時數並儲存 → 重新整理後數值不變', got == vals, str(got))
        home_empty = True
        await pg.goto(BASE + Q + '#/home'); await pg.wait_for_timeout(400)
        record('FR-07', '無計畫：首頁引導建立第一份計畫', await pg.locator('text=建立第一份計畫').count() == 1)

        # ---------------- FR-03 建立計畫驗證 ----------------
        await pg.goto(BASE + Q + '#/create'); await pg.wait_for_selector('#plan-name')
        disabled0 = await pg.locator('#btn-generate').is_disabled()
        await pg.fill('#plan-name', '期末考計畫')
        await fill_subject(pg, 0, '統計學', '2026-12-03', ['第 1 章'])
        e1 = await pg.locator('[data-subject-card] .err').first.inner_text() if False else await pg.locator('[data-subject-card]').first.inner_text()
        disabled1 = await pg.locator('#btn-generate').is_disabled()
        record('FR-03', '考試日早於今天 → 顯示錯誤且不能送出', disabled1 and '考試日期要在今天之後' in e1)
        card0 = pg.locator('[data-subject-card]').first
        await card0.locator('input[type=date]').fill('2026-12-14')
        await card0.locator('.chip button').first.click()
        disabled2 = await pg.locator('#btn-generate').is_disabled()
        miss = await pg.locator('#missing').inner_text()
        record('FR-03', '章節數為 0 → 按鈕停用並標示欄位', disabled0 and disabled2 and '章節' in miss, miss)
        for c in ['第 1 章', '第 2 章', '第 3 章', '第 4 章', '第 5 章']:
            await card0.locator('input[id$="-ch"]').fill(c); await card0.locator('input[id$="-ch"]').press('Enter')
        await card0.locator('[data-feel="hard"]').click()
        await pg.click('#btn-add-subject')
        await fill_subject(pg, 1, '組織行為', '2026-12-17', [f'第 {i} 章' for i in range(1, 7)])
        await pg.click('#btn-add-subject')
        card2 = pg.locator('[data-subject-card]').nth(2)
        await card2.locator('input[id$="-name"]').fill('英文')
        await card2.locator('input[type=date]').fill('2026-12-21')
        await card2.locator('[data-feel="easy"]').click()
        # FR-13 貼上公告拆章節
        await card2.locator('button', has_text='貼上公告').click()
        await pg.fill('#notice-ta', '期末考範圍：Unit 1 Travel、Unit 2 Food、Unit 3 Health、Unit 4 Money')
        await pg.locator('.modal button', has_text='幫我拆章節').click()
        await wait_waiting_done(pg)
        n_found = await pg.locator('.modal input[aria-label^="章節"]').count()
        await pg.click('.modal [data-action="add"]'); await pg.wait_for_timeout(300)
        chips = await card2.locator('.chip').count()
        record('FR-13', '貼上公告文字 → AI 回傳章節清單，可編輯後匯入', n_found == 4 and chips == 4, f'{n_found} 個')
        record('FR-03', '輸入 3 科、考試日、章節、難易度 → 可送出', not await pg.locator('#btn-generate').is_disabled())
        await pg.screenshot(path=f'{SHOTS}/08_create_1440.png', full_page=True)

        # ---------------- FR-04 AI 產生排程 ----------------
        t0 = time.time()
        await pg.click('#btn-generate')
        await wait_waiting_done(pg)
        el = time.time() - t0
        on_preview = await pg.locator('#btn-adopt').count() == 1
        check = await pg.evaluate("""async () => {
          const s = await import('./js/scheduler.js');
          const d = JSON.parse(localStorage.getItem('bhy-cache:draft'));
          const prof = JSON.parse(localStorage.getItem('bhy-cloud:mock-new')).user;
          const subjects = d.form.subjects;
          const start = '2026-12-05';
          const req = s.buildRequirement({ subjects, startDate: start, ctx: { settings: prof, exceptions: {}, otherMinutes: {} } });
          const errs = s.checkSchedule({ tasks: d.tasks, subjects, startDate: start, ctx: { settings: prof, exceptions: {}, otherMinutes: {} }, mode: 'interleave', demand: req.demand });
          const allCh = subjects.every(x => x.chapters.every(c => d.tasks.some(t => t.subjectId === x.id && t.title.startsWith(c))));
          return { errs: errs.map(e => e.msg), allCh, feasible: d.feasible, n: d.tasks.length };
        }""")
        record('FR-04', '3 科計畫按「幫我排計畫」→ 30 秒內出現預覽', on_preview and el < 30, f'{el:.1f}s')
        record('FR-04', '排程通過 5 條檢查規則、章節全部排到', check['feasible'] and not check['errs'] and check['allCh'], json.dumps(check, ensure_ascii=False)[:200])
        await pg.screenshot(path=f'{SHOTS}/09_preview_1440.png', full_page=True)

        # ---------------- FR-06（預覽）拖曳、重新產生不寫入、採用寫入 ----------------
        chip = pg.locator('.cal .ev[draggable=true]').first
        tid = await chip.get_attribute('data-task')
        src_date = await chip.evaluate("e => e.closest('.cell').dataset.date")
        dst = '2026-12-06' if src_date != '2026-12-06' else '2026-12-07'
        await chip.drag_to(pg.locator(f'.cal .cell[data-date="{dst}"]'))
        await pg.wait_for_timeout(300)
        d = json.loads(await pg.evaluate("localStorage.getItem('bhy-cache:draft')"))
        moved = [t for t in d['tasks'] if t['id'] == tid][0]['date'] == dst
        record('FR-06', '預覽可拖曳改日期', moved)
        await pg.click('#btn-regen'); await wait_waiting_done(pg)
        db = await cloud(pg, 'mock-new')
        record('FR-06', '按「重新產生」不寫入資料庫', len(db['plans']) == 0)
        await pg.click('#btn-adopt'); await pg.wait_for_timeout(1000)
        db = await cloud(pg, 'mock-new')
        n_tasks = sum(len(v) for v in db['tasks'].values())
        record('FR-06', '按「採用計畫」後任務寫入資料庫並回首頁', len(db['plans']) == 1 and n_tasks == check['n'] and '#/home' in pg.url, f'{n_tasks} 項')

        # ---------------- FR-05 時間不夠 ----------------
        await pg.evaluate("localStorage.removeItem('bhy-cache:createForm')")
        await pg.goto(BASE + Q + '#/create'); await pg.wait_for_selector('#plan-name')
        await pg.fill('#plan-name', '補考計畫')
        await fill_subject(pg, 0, '微積分', '2026-12-13', [f'第 {i} 章' for i in range(1, 11)], 'hard')
        await pg.click('#btn-generate'); await wait_waiting_done(pg)
        sug = await pg.locator('[data-suggestion]').count()
        bad_pill = await pg.locator('.ok-pill.bad').count()
        feas = await pg.locator('[data-suggestion]:has(.pace-ok)').count()
        record('FR-05', '時間明顯不足 → 不硬塞，標示排不下並列出建議', sug >= 2 and feas >= 1 and bad_pill == 1 and await pg.locator('#btn-adopt').is_disabled(), f'{sug} 個建議')
        await pg.screenshot(path=f'{SHOTS}/10_infeasible_1440.png', full_page=True)
        await pg.locator('[data-suggestion]:has(.pace-ok) button').first.click(); await wait_waiting_done(pg)
        record('FR-05', '選擇建議後重算 → 排得下', await pg.locator('.ok-pill.bad').count() == 0 and not await pg.locator('#btn-adopt').is_disabled())
        # 未採用離開 → 提醒
        await pg.click('.sidebar a[href="#/home"]'); await pg.wait_for_timeout(500)
        await pg.screenshot(path=f'{SHOTS}/dbg_leave.png')
        record('FR-05', '未採用離開頁面時提醒', await pg.locator('.modal', has_text='還沒採用').count() == 1, f"modal={await pg.locator('.modal').count()} url={pg.url}")
        await pg.click('.modal [data-action="true"]'); await pg.wait_for_timeout(400)

        # ---------------- NFR-05 AI 失敗 ----------------
        await pg.evaluate("localStorage.removeItem('bhy-cache:createForm')")
        await pg.goto(BASE + '?mock=1&today=2026-12-04&ai=fail&aiTimeout=3000#/create'); await pg.wait_for_selector('#plan-name')
        await pg.fill('#plan-name', '測試失敗')
        await fill_subject(pg, 0, '物理', '2026-12-20', ['第 1 章', '第 2 章'])
        await pg.click('#btn-generate')
        await pg.wait_for_selector('.err-box', timeout=20000)
        detail = await pg.locator('.err-box').inner_text()
        record('NFR-05', 'AI 失敗時顯示原因、技術細節與「再試一次」，資料保留', '錯誤代碼' in detail and 'App Check' in detail and await pg.locator('[data-waiting] button', has_text='再試一次').count() == 1)
        await pg.screenshot(path=f'{SHOTS}/11_ai_error_1440.png')
        await pg.locator('[data-waiting] button', has_text='取消').click()
        record('NFR-05', '取消後填寫內容仍在', await pg.input_value('#plan-name') == '測試失敗')
        new_plan = list(db['plans'])[0]
        await pg.goto(BASE + '?mock=1&today=2026-12-04&ai=fail#/plan/' + new_plan); await pg.wait_for_selector('.side-panel')
        await pg.locator('.side-panel .dashed-btn').click()
        await pg.fill('#td-title', 'AI 失敗時手動加的任務'); await pg.click('.modal [data-action="save"]'); await pg.wait_for_timeout(500)
        db = await cloud(pg, 'mock-new')
        record('NFR-05', 'AI 失敗時仍可手動新增任務', any(t['title'] == 'AI 失敗時手動加的任務' for t in db['tasks'][new_plan].values()))

        # ---------------- 第 8 章 模型備援 ----------------
        await pg.evaluate("localStorage.removeItem('bhy-cache:createForm')")
        await pg.goto(BASE + '?mock=1&today=2026-12-04&ai=503#/create'); await pg.wait_for_selector('#plan-name')
        await pg.fill('#plan-name', '備援測試')
        await fill_subject(pg, 0, '化學', '2026-12-20', ['第 1 章', '第 2 章'])
        await pg.click('#btn-generate'); await wait_waiting_done(pg)
        d = json.loads(await pg.evaluate("localStorage.getItem('bhy-cache:draft')"))
        record('AI', '第一個模型 503 → 自動改用下一個模型', d['model'] == 'gemini-3.5-flash-lite', f"model={d['model']} feasible={d['feasible']} url={pg.url}")
        await pg.evaluate("localStorage.removeItem('bhy-cache:draft')")

        # ---------------- FR-02 設定變更詢問重排 ----------------
        await pg.goto(BASE + Q + '#/settings'); await pg.wait_for_selector('#hours-mon')
        await pg.fill('#hours-sat', '2'); await pg.click('#btn-save-settings'); await pg.wait_for_timeout(600)
        asked = await pg.locator('.modal', has_text='要依新時間重新排程嗎').count() == 1
        db_before = json.dumps((await cloud(pg, 'mock-new'))['tasks'], sort_keys=True)
        await pg.click('.modal [data-action="false"]'); await pg.wait_for_timeout(300)
        db_after = json.dumps((await cloud(pg, 'mock-new'))['tasks'], sort_keys=True)
        record('FR-02', '修改設定不自動改任務，並詢問「要依新時間重新排程嗎？」', asked and db_before == db_after)

        # ---------------- 略過設定 → 每天 2 小時 ----------------
        await pg.evaluate("localStorage.removeItem('bhy-cloud:mock-new')")
        await pg.reload(); await pg.wait_for_selector('#ob-skip')
        await pg.click('#ob-skip'); await pg.wait_for_timeout(700)
        u = (await cloud(pg, 'mock-new'))['user']
        record('FR-02', '略過設定 → 每天預設 2 小時', all(v == 2 for v in u['weeklyHours'].values()) and u['onboarded'])

        # ---------------- NFR-03 未登入無法讀寫 ----------------
        res = await pg.evaluate("""async () => {
          const { data } = await import('./js/data.js');
          try { await data.getUser('mock-demo'); return 'allowed'; } catch (e) { return e.code; }
        }""")
        record('NFR-03', '讀取別人的資料被拒絕（permission-denied）', res == 'permission-denied', res)

        record('NFR', '過程中沒有 JavaScript 錯誤', not errors, ' | '.join(errors[:3]))
        await browser.close()

    passed = sum(1 for r in results if r[2])
    print(f'\n{passed}/{len(results)} 通過')
    with open('tests/e2e-results.json', 'w') as f:
        json.dump([{'fr': r[0], 'name': r[1], 'ok': r[2], 'note': r[3]} for r in results], f, ensure_ascii=False, indent=1)
    sys.exit(0 if passed == len(results) else 1)

asyncio.run(main())
