"""Render the packaged UI in an ephemeral headless context with synthetic data only."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json
import os
import zipfile
import tempfile

with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    root = Path(tmp)
    with zipfile.ZipFile('dist/TabbyVPN-store.zip') as package:
        assert package.testzip() is None
        assert all('/' not in f and (f=='LICENSE' or f.endswith(('.png','.js','.html','.css','.json'))) for f in package.namelist())
        package.extractall(root)
    manifest = json.loads((root/'manifest.json').read_text())
    version = manifest['version']
    browser = pw.chromium.launch(headless=True,executable_path=os.getenv('TABBY_BROWSER',r'C:\Program Files\Google\Chrome Beta\Application\chrome.exe'))
    page = browser.new_page(viewport={'width':1280,'height':800})
    page.set_default_timeout(4000)
    errors = []
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('https://**/*',lambda r:r.abort())
    page.add_init_script('window.fixture='+json.dumps(manifest)+""";
      const saved={'auto:example.com':{route:'@Sweden'},'site:example.org':'@UK'}
      const info={device:'Example device',routes:['@UK','@Sweden','@USA'],companion:fixture.version}
      const status={badge:'VPN',title:'Mullvad route active',detail:'example.com · Last verified in Stockholm, Sweden',connections:1,sites:1}
      const api={
        getPlatformInfo:async()=>({os:'win',arch:'x86-64'}),getManifest:()=>fixture,
        sendNativeMessage:async()=>{if(!window.mock)throw Error('offline');return window.mock==='old'?{}:window.mock==='new'?{companion:fixture.version}:info},
        sendMessage:async m=>m.action==='tabStatus'?status:m.action==='running'?[{name:'example.com',tabs:1,location:'Stockholm, Sweden'}]:info
      }
      Object.assign(window.chrome,{runtime:api,storage:{local:{get:async()=>saved,remove:async()=>{}}},permissions:{contains:async()=>true},tabs:{query:async()=>[{id:1,url:'https://example.com/'}]}})
    """)
    def load(name):
        page.goto((root/(name+'.html')).as_uri())
    load('account')
    page.locator('#download').wait_for()
    assert page.locator('#download').get_attribute('href')==f'https://github.com/beaglemoo/TabbyVPN/releases/download/v{version}/TabbyVPN-Setup.exe'
    assert not page.locator('#number').is_visible()
    page.screenshot(path='dist/companion.png')
    page.evaluate("window.mock='old'")
    page.click('#retrySetup')
    page.get_by_text('Update TabbyVPN Companion',exact=True).wait_for()
    page.evaluate("window.mock='new';window.dispatchEvent(new Event('focus'))")
    page.locator('#number').wait_for()
    assert page.locator('#install').is_hidden()
    page.fill('#number','123')
    page.click('#connect')
    assert '16 digits' in page.locator('#status').inner_text()
    assert page.input_value('#number')==''
    page.evaluate("window.mock='linked'")
    page.fill('#number','0000 0000 0000 0000')
    page.click('#connect')
    page.locator('#country').wait_for()
    assert page.input_value('#number')==''
    load('account')
    page.evaluate("window.mock='linked';window.dispatchEvent(new Event('focus'))")
    page.locator('#country').wait_for()
    assert page.locator('#country').input_value()=='@UK'
    page.evaluate("window.mock='linked'")
    page.screenshot(path='dist/connected.png')
    load('manage')
    page.locator('#sites .row').first.wait_for()
    page.screenshot(path='dist/routes.png')
    load('popup')
    page.locator('#open:enabled').wait_for()
    assert page.locator('#remember').is_checked()
    assert page.locator('#route').input_value()=='@Sweden'
    page.locator('body').screenshot(path='dist/example.png')
    page.goto((Path('extension').resolve()/'account.html').as_uri())
    page.evaluate("fixture.version_name='';window.dispatchEvent(new Event('focus'))")
    page.locator('#localBuild').wait_for()
    assert page.locator('#download').is_hidden()
    page.evaluate("chrome.runtime.getPlatformInfo=async()=>({os:'mac',arch:'arm64'})")
    page.click('#retrySetup')
    page.get_by_text('Windows x64 required',exact=True).wait_for()
    assert page.locator('#instructions').is_hidden()
    assert not errors,errors
    browser.close()
    print('Packaged setup, upgrade, sign-in, routes and popup fixtures passed')
