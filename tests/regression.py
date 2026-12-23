# 在瀏覽器裡走一遍畫面。需要 playwright 和 Chrome。
from pathlib import Path
from playwright.sync_api import sync_playwright
root = Path(__file__).resolve().parents[1]
WARNING = '本作品提供之資訊僅供輔助參考，不能取代獸醫師之診斷、治療或專業建議。'
results = []

def check(name, passed, detail=''):
    print('PASS' if passed else 'FAIL', name, str(detail)[:70])
    results.append(bool(passed))

with sync_playwright() as driver:
    browser = driver.chromium.launch(channel='chrome', args=['--disable-gpu'])
    page = browser.new_page()
    page.set_default_timeout(3000)
    page.route('http**/*', lambda route: route.abort())
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto((root / 'index.html').as_uri())
    triage = lambda: page.locator('#triageResult')
    level = lambda: (triage().get_attribute('class') or '')

    def say(text, species='dog'):
        page.locator(f'button[data-species={species}]').click()
        page.locator('#freeText').fill(text)
        page.locator('#parseBtn').click()

    check('警語放在建議畫面上方', WARNING in page.locator('.advice-note').text_content())
    for s in ['牠今天牙齦變紫', '牙齦發紫', '舌頭發青', '牙齦發白', '牙齦沒有變紫，但舌頭發青']:
        say(s)
        check(s, 'level-3' in level(), level())
    for s in ['沒有牙齦發紫', '牙齦沒有發白', '呼吸很平穩']:
        say(s)
        check(s, 'level-3' not in level(), level())
    say('奇怪的咕嘰')
    check('讀不出來時不亂猜', '沒有讀到症狀' in triage().text_content())

    page.locator('[data-example][data-kind=cat]').click()
    check('貓尿不出來是急診', 'level-3' in level())
    reading = page.locator('#parseResult').text_content()
    check('讀出嘔吐兩次和沒拉肚子', '嘔吐' in reading and '兩次' in reading and '拉肚子' in reading)
    page.locator('[data-followup]').first.click()
    page.locator('#toSummary').click()
    card = page.locator('#sbarCard').text_content()
    check('摘要有 SBAR 四段', all(k in card for k in ['主訴', '背景', '初步分級', '建議與待確認']))
    check('純文字版有警語', WARNING in page.locator('#summaryText').text_content())

    page.locator('[data-tab=symptoms]').click()
    page.locator('[data-example][data-kind=dog]').first.click()
    reading = page.locator('#parseResult').text_content()
    check('軟趴趴、聞一聞就走掉讀得懂', '精神變差' in reading and '不吃' in reading and '拉肚子' in reading)
    page.locator('[data-followup]').nth(2).click()
    check('叫不太醒就升到急診', 'level-3' in level())

    say('停車場在哪裡')
    check('問停車不亮紅燈', 'level-3' not in level() and '沒有提到症狀' in triage().text_content())
    say('狗可以吃巧克力嗎')
    check('問能不能吃，提醒先不要給', 'level-3' not in level() and '先不要給' in triage().text_content())
    say('三個月大的小狗，疫苗還沒打完，今天拉肚子')
    check('幼犬拉肚子排一天內就診', 'level-2' in level(), level())
    say('狗在生，已經用力快一小時了都沒出來')
    check('難產亮紅燈', 'level-3' in level(), level())

    page.locator('#emergencyBtn').click()
    check('緊急清單打得開', page.locator('#emergencyDialog').is_visible())
    page.locator('#emergencyClose').click()

    page.set_viewport_size({'width': 390, 'height': 844})
    check('手機寬度不用左右捲', page.evaluate('document.documentElement.scrollWidth - window.innerWidth') <= 0)
    check('沒有程式錯誤', not errors, errors)
    browser.close()
assert all(results), results
