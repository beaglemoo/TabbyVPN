const byId = id => document.getElementById(id)
const url = byId('url')
const route = byId('route')
const remember = byId('remember')
const launch = byId('open')
const guide = byId('guide')
byId('manage').onclick = () => chrome.runtime.openOptionsPage()
const auto = byId('auto')
auto.onclick = () => {
  const host = page()?.hostname.replace(/\.$/,'')
  chrome.tabs.create({url:chrome.runtime.getURL('manage.html') + '?' + new URLSearchParams({host, route:route.value})})
}
const statusLine = byId('status')
byId('setup').onclick = () => {
  guide.open = !guide.open
  if (guide.open) guide.scrollIntoView()
}
function page() {
  try {
    const u = new URL(url.value)
    if (['http:', 'https:'].includes(u.protocol) && !u.username && !u.password && u.href.length < 8192) return u
  } catch {}
}
function show(message, error = false) {
  statusLine.textContent = message
  statusLine.className = error ? 'error' : ''
}
function showCounts(state) {
  const text = byId('connections')
  if (!Number.isInteger(state?.connections)) {
    text.textContent = 'Connection count unavailable'
    return
  }
  text.textContent = state.connections+' VPN connection'+(state.connections===1?'':'s')+
    ' · '+state.sites+' routed site'+(state.sites===1?'':'s')
}
let windowId, currentId
let saved = {}
function suggest() {
  const host = page()?.hostname.replace(/\.$/,'')
  const rule = saved['auto:' + host]
  auto.disabled = !host || route.disabled
  auto.textContent = 'Manage site rules'
  const preferred = rule?.route || saved['site:' + host]
  remember.checked = Boolean(rule)
  remember.disabled = !host || route.disabled
  route.value = preferred || route.options[0]?.value || ''
  if (preferred && !route.value) show('Saved exit missing. Select a replacement.', true)
  else if (!route.disabled) show(rule ? 'Automatic routing saved for '+host+'.' :
    preferred ? 'Saved exit only. Tick the box to reconnect automatically.' : '')
}
url.oninput = suggest
async function saveRule() {
  const host = page()?.hostname.replace(/\.$/,'')
  const automatic = remember.checked
  const choice = route.value
  launch.disabled = url.disabled = route.disabled = remember.disabled = auto.disabled = true
  try {
    if (!host || (automatic && !choice)) throw Error('Choose a site and an available exit.')
    if (automatic && !await chrome.permissions.request({origins:['*://'+host+'/*']})) {
      throw Error('Site access declined. No change made.')
    }
    show(automatic ? 'Saving rule and checking the exit…' : 'Pausing automatic routing…')
    const result = await chrome.runtime.sendMessage({action:'update',host,route:choice,automatic,tabId:currentId})
    if (!result?.ok) throw Error(result?.error || 'Could not save this rule.')
    saved = await chrome.storage.local.get(null)
    if (result.status) {
      showCounts(result.status)
      byId('current').dataset.badge = result.status.badge
      byId('routeState').textContent = result.status.title
      byId('routeDetail').textContent = result.status.detail
    }
    if (result.warning) return show('Rule saved. '+result.warning,true)
    show(automatic ? 'Automatic routing saved for '+host+'. Reconnects after Chrome restarts.' :
      'Automatic routing paused. Close existing routed tabs to stop the route.')
  } catch (error) {
    remember.checked = Boolean(saved['auto:'+host])
    if (remember.checked) route.value = saved['auto:'+host].route
    show(error.message,true)
  } finally {
    launch.disabled = url.disabled = route.disabled = remember.disabled = auto.disabled = false
  }
}
remember.onchange = saveRule
route.onchange = () => { if (remember.checked) return saveRule() }
document.querySelector('form').onsubmit = async event => {
  event.preventDefault()
  const target = page()
  if (!target || !route.value) return show('Choose an exit and enter an HTTP or HTTPS URL without credentials.', true)
  const choice = route.value
  launch.disabled = url.disabled = route.disabled = remember.disabled = true
  show('Checking your Mullvad exit…')
  try {
    const result = await chrome.runtime.sendMessage({route:choice, url:target.href, windowId})
    if (!result?.open) return show(result?.error || 'Could not open the tab.', true)
    saved = await chrome.storage.local.get(null)
    show('Mullvad exit verified. Tab opened.')
  } catch {
    show('Lost contact with TabbyVPN. Check the helper and reopen this popup.', true)
  } finally {
    launch.disabled = url.disabled = route.disabled = remember.disabled = false
  }
}
async function init() {
  const [tab] = await chrome.tabs.query({active:true, currentWindow:true})
  currentId = tab?.id
  windowId = tab?.windowId
  const state = await chrome.runtime.sendMessage({action:'tabStatus',tabId:tab?.id}).catch(()=>null)
  showCounts(state)
  byId('current').dataset.badge = state?.badge || ''
  byId('routeState').textContent = state?.title || 'Route status unknown'
  byId('routeDetail').textContent = state?.detail || 'Reopen TabbyVPN to check this tab.'
  url.value = tab?.url || ''
  if (!page()) url.value = ''
  saved = await chrome.storage.local.get(null)
  if (page() && (state?.badge === 'VPN' || saved['label:'+page().hostname.replace(/\.$/,'')])) {
    const host = page().hostname.replace(/\.$/,'')
    const label = byId('labelTab')
    let enabled = !!saved['label:'+host]
    function renderLabel() {
      label.hidden = false
      label.textContent = enabled ? 'Hide [VPN] in tab titles' : 'Show [VPN] in tab titles'
    }
    renderLabel()
    label.onclick = async () => {
      label.disabled = true
      try {
        if (!state?.canLabel) {
          return show('Reload TabbyVPN at chrome://extensions, then reopen the routed site.',true)
        }
        if (!enabled && !await chrome.permissions.request({origins:['*://'+host+'/*']})) {
          return show('Site access declined. The toolbar badge still works.',true)
        }
        const reply = await chrome.runtime.sendMessage({action:'label',host,tabId:tab.id,enabled:!enabled})
        if (!reply?.ok) throw Error(reply?.error || 'Reload TabbyVPN at chrome://extensions and retry.')
        enabled = !enabled
        renderLabel()
        show(enabled ? 'Tab titles enabled for '+host : 'Tab titles restored.')
      } catch (error) { show(error.message || 'Reopen TabbyVPN and retry.',true) }
      finally { label.disabled = false }
    }
  }
  const result = await chrome.runtime.sendMessage({})
  if (!compatible(result?.companion)) {
    byId('account').textContent = result?.error ? 'Set up TabbyVPN Companion' : 'Update TabbyVPN Companion'
    byId('account').className = 'start'
    // Keep already configured local previews usable during a companion upgrade.
    if (!result?.routes?.length || result.companion) {
      document.querySelector('form').hidden = true
      return show('Open setup to connect the Windows companion.')
    }
  }
  if (result?.device && compatible(result.companion)) {
    byId('account').textContent = 'Manage Mullvad device'
    byId('slots').hidden = false
    byId('slots').textContent = slotSummary(result.device,saved.deviceUsage)
  }
  if (!result?.routes?.length) {
    launch.disabled = route.disabled = true
    route.replaceChildren(new Option('No exits available', ''))
    guide.open = Boolean(result?.error)
    byId('account').className = 'start'
    document.querySelector('form').hidden = true
    return show(result?.error || 'Sign in once to choose a country.', Boolean(result?.error))
  }
  route.replaceChildren(...exitOptions(result.routes))
  route.disabled = launch.disabled = false
  suggest()
}
init().catch(() => {
  guide.open = true
  show('Setup incomplete. Check the Windows helper.', true)
})
