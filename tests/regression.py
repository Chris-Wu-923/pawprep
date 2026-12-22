from pathlib import Path
from playwright.sync_api import sync_playwright
import json
root=Path(__file__).resolve().parents[1]
results=[]
def check(key,actual,passed):
 print("PASS" if passed else "FAIL",key,str(actual)[:65])
 results.append(bool(passed))
def txt(id):return page.locator('#'+id).text_content()
def fill(id,v):page.locator('#'+id).fill(v)
def click(id):page.locator('#'+id).click()
def load():
 page.goto((root/'index.html').as_uri())
 page.set_default_timeout(2000)
def stable():
 load()
 page.locator('#scenarioTabs button').last.click()
def day(d,u):
 fill('newDrinkMl',d)
 fill('newUrineCount',u)
 click('addDayBtn')
def note(t):
 fill('note',t)
 click('infer')
with sync_playwright() as driver:
 browser=driver.chromium.launch(channel="chrome",args=['--disable-gpu'])
 page=browser.new_page()
 page.route("http**/*",lambda route:route.abort())
 page.on("pageerror",lambda e:check('JS',e,False))
 load()
 page.locator('[data-tab=symptoms]').click()
 for s in ['牠今天牙齦變紫','牙齦發紫','舌頭發青','牙齦發白','牙齦沒有變紫，但舌頭發青','沒有牙齦發紫','牙齦沒有發白','奇怪的咕嘰']:
  fill('freeText',s)
  out=txt('triageResult')
  check(s,out,('尚未可靠辨識' in out if s=='奇怪的咕嘰' else ('3 級' in txt('guard'))==('沒有' not in s or '但' in s)))
 check('估算',None,'估算示例，不是餵食或減重指示' in page.content())
 browser.close()
assert all(results), results
