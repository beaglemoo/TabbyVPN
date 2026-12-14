"""Opt-in native integration check. Requires a clean TabbyVPN installation location."""
import os
import json
import shutil
import tempfile
import winreg
import subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright

home = Path(os.environ['LOCALAPPDATA'])/'TabbyVPN'
if home.exists():
    raise RuntimeError('Requires no existing TabbyVPN folder')
try:
    with winreg.OpenKey(winreg.HKEY_CURRENT_USER,r'Software\Google\Chrome\NativeMessagingHosts\app.tabbyvpn.bridge'):
        raise RuntimeError('Existing registration')
except FileNotFoundError:
    pass

def install(arg):
    subprocess.run(['powershell.exe','-NoProfile','-File','Install.ps1',arg],check=True)

with tempfile.TemporaryDirectory() as scratch, sync_playwright() as p:
    browser = p.chromium.launch_persistent_context('',executable_path=r'C:\Program Files\Google\Chrome Beta\Application\chrome.exe',
        args=['--enable-unsafe-extension-debugging'],ignore_default_args=['--disable-extensions'])
    session = browser.browser.new_browser_cdp_session()
    extension = session.send('Extensions.loadUnpacked',{'path':str(Path('extension').resolve())})['id']
    print(extension)
    install(extension)
    test = home/'Routes'/'se-sto-wg-001.conf'
    try:
        test.write_text('invalid test key')
        page = browser.new_page()
        page.goto('chrome-extension://'+extension+'/popup.html')
        page.locator("#route:enabled, #status:not(:empty)").first.wait_for(timeout=5000)
        assert page.locator('#route').input_value()=='se-sto-wg-001',page.locator('body').inner_text()
        page.locator('#url').fill('https://example.com/')
        page.locator('body').screenshot(path='dist/smoke-popup.png')
        page.locator('#open').click()
        page.get_by_text('Use a single-server',exact=False).wait_for(timeout=5000)
        assert page.evaluate('chrome.storage.local.get(null)')=={}
        print('Native communication passed')
        # Pregrant just one synthetic host in a disposable test build.
        fixture = shutil.copytree('extension',Path(scratch)/'test')
        manifest = fixture/'manifest.json'
        manifest.write_text(json.dumps({**json.loads(manifest.read_text()),'host_permissions':['*://tabby.invalid/*']}))
        ext = session.send('Extensions.loadUnpacked',{'path':str(fixture)})['id']
        install(ext)
        page.goto('chrome-extension://'+ext+'/manage.html')
        page.get_by_text('Test',exact=True).wait_for(timeout=4000)
        page.locator('#host').fill('tabby.invalid')
        page.locator('#save').click()
        page.locator('#sites .row').wait_for(timeout=3000)
        page.screenshot(path='dist/manage.png',full_page=True)
        visit = browser.new_page()
        visit.goto('https://tabby.invalid/path?q=one')
        assert visit.url.endswith('/https://tabby.invalid/path?q=one')
        visit.locator('#retry').wait_for(timeout=5000)
        assert 'single-server' in visit.locator('#status').inner_text()
        page.get_by_text('Pause',exact=True).click()
        page.get_by_text('Enable',exact=True).wait_for(timeout=3000)
        assert not page.evaluate('chrome.declarativeNetRequest.getDynamicRules()')
        print('Automatic routing and pause passed')
    finally:
        browser.close()
        test.unlink(missing_ok=True)
        install('-Uninstall')
        test.parent.rmdir()
        home.rmdir()

