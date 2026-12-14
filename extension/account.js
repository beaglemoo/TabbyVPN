const item = id => document.getElementById(id)
const statusLine = item('status')
const country = item('country')
const input = item('number')
const native = message => chrome.runtime.sendNativeMessage('app.tabbyvpn.bridge', message)
function show(message, failed = false) {
  statusLine.textContent = message
  statusLine.className = failed ? 'error' : ''
}
async function run(task) {
  const buttons = document.querySelectorAll('button')
  country.disabled = true
  buttons.forEach(button => button.disabled = true)
  try { await task() }
  catch { show('Unable to reach the Windows helper. Check the installation and reopen this page.',true) }
  finally { country.disabled = false; buttons.forEach(button => button.disabled = false) }
}
async function update(action, account, detected) {
  const result = detected || await native({action,account})
  if (result.error) return show(result.error,true)
  const linked = Boolean(result.device)
  if (!linked || action==='link') await chrome.storage.local.remove('deviceUsage')
  item('slots').textContent = slotSummary(result.device,(await chrome.storage.local.get('deviceUsage')).deviceUsage)
  item('handoff').dataset.step = linked ? '3' : '2'
  item('entry').hidden = linked
  item('linked').hidden = !linked
  item('heading').textContent = linked ? 'Mullvad linked' : 'Connect Mullvad'
  show('')
  if (!linked) {
    if (action === 'link') show('Update the TabbyVPN Windows helper to enable account sign-in.',true)
    return
  }
  const names = result.routes.filter(name => name.startsWith('@'))
  item('device').textContent = result.device + ' · ' + names.length + ' countries available'
  country.replaceChildren(...exitOptions(names))
  const preferred = [country.dataset.selected, '@UK', '@United Kingdom'].find(name => names.includes(name))
  if (preferred) country.value = preferred
  if (action === 'link') {
    show('Verifying the exit through Mullvad…')
    const check = await native({route:country.value,test:true})
    show(check.location ? 'Exit verified in ' + check.location : check.error || 'Exit verification failed.', !check.location)
  }
}
item('login').onsubmit = event => {
  event.preventDefault()
  const number = input.value.replace(/\s/g,'')
  input.value = ''
  if (!/^\d{16}$/.test(number)) return show('Enter all 16 digits of your Mullvad number.',true)
  show('Registering your device with Mullvad…')
  run(() => update('link',number))
}
item('routes').onclick = () => chrome.runtime.openOptionsPage()
item('diagnose').onsubmit = event => {
  event.preventDefault()
  const account = item('verifyNumber').value.replace(/\s/g,'')
  item('verifyNumber').value = ''
  if (!/^\d{16}$/.test(account)) return show('Enter all 16 digits of your Mullvad number.',true)
  show('Checking subscription and device key…')
  run(async () => {
    const result = await native({action:'validate',account})
    if (!result.valid) return show(result.error || 'Update the Windows helper.',true)
    if (!result.device || !Number.isInteger(result.deviceCount) || result.deviceCount<1) {
      return show('Account active. Update the Windows helper to see device usage.',true)
    }
    const deviceUsage = {device:result.device,count:result.deviceCount,checked:Date.now()}
    await chrome.storage.local.set({deviceUsage})
    item('slots').textContent = slotSummary(result.device,deviceUsage)
    show('Account active. The device key and address match.')
  })
}
item('refresh').onclick = () => run(() => update('refresh'))
item('forget').onclick = () => {
  if (confirm('Remove the local key? This cannot be undone. Your device slot stays registered at Mullvad.')) run(() => update('forget'))
}
country.onchange = () => { country.dataset.selected = country.value; show('') }
item('check').onclick = () => run(async () => {
  const place = exitLabel(country.value)
  show('Verifying a Mullvad exit in ' + place + '…')
  const timer = setTimeout(() => show('Checking another route to ' + place + '…'),3500)
  let result
  try {
    result = await chrome.runtime.sendMessage({route:country.value,checkOnly:true})
  } finally { clearTimeout(timer) }
  show(result.open ? 'Check tab opened via ' + result.location : result.error,!result.open)
})
let timer, checking = false, complete = false, attempts = 0
async function detect() {
  if (complete || checking) return
  checking = true
  clearTimeout(timer)
  try {
    const info = await chrome.runtime.getPlatformInfo()
    const version = chrome.runtime.getManifest().version
    const supported = info.os==='win' && info.arch==='x86-64'
    const result = supported ? await native({action:'status'}).catch(()=>null) : null
    if (result && compatible(result.companion)) {
      complete = true
      item('install').hidden = true
      item('accountFlow').hidden = false
      item('version').textContent = 'Companion '+result.companion+' connected'
      return await update('status',null,result)
    }
    item('handoff').dataset.step = '1'
    item('install').hidden = false
    if (!supported) {
      item('instructions').hidden = true
      item('installTitle').textContent = 'Windows x64 required'
      return show('This companion does not support your platform.',true)
    }
    item('installTitle').textContent = result ? 'Update TabbyVPN Companion' : 'Install TabbyVPN Companion'
    const store = chrome.runtime.getManifest().version_name === version+' (Store)'
    item('localBuild').hidden = store
    item('download').hidden = !store
    if (store) item('download').href = 'https://github.com/beaglemoo/TabbyVPN/releases/download/v'+version+'/TabbyVPN-Setup.exe'
    show(++attempts<60 ? 'Waiting for the companion…' : 'Select Check again when installation finishes.')
    if (attempts<60) timer = setTimeout(detect,3000)
  } catch { show('Could not finish setup. Reopen TabbyVPN.',true) }
  finally { checking = false }
}
item('retrySetup').onclick = () => { attempts=0; detect() }
window.addEventListener('focus',()=>{ if (!complete) detect() })
detect()
