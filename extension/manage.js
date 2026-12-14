const el = id => document.getElementById(id)
const send = msg => chrome.runtime.sendMessage(msg)
const params = new URLSearchParams(location.search)
const origins = host => ({origins:['*://' + host + '/*']})
let sites = []
let exits = []

function status(message, error = false) {
  el('status').textContent = message
  el('status').className = error ? 'error' : ''
}
function row(parent, title, detail, actions = {}) {
  const item = document.createElement('div')
  item.className = 'row'
  const text = document.createElement('div')
  const strong = document.createElement('strong')
  strong.textContent = title
  const sub = document.createElement('p')
  sub.textContent = detail
  text.append(strong,sub)
  item.append(text)
  for (const [label, callback] of Object.entries(actions)) {
    const button = document.createElement('button')
    if (label === 'Forget') button.className = 'remove'
    button.textContent = label
    button.onclick = async () => {
      button.disabled = true
      try { await callback(sub) }
      catch { sub.textContent = 'Could not complete this action. Try again.' }
      finally { button.disabled = false }
    }
    item.append(button)
  }
  el(parent).append(item)
}
function edit(host, route) {
  el('host').value = host
  el('route').value = route
  el('host').focus()
  window.scrollTo(0,0)
}
async function disable(host, forget) {
  const result = await send({action:'update',host,automatic:false,forget})
  if (!result.ok) throw Error()
  if (forget) await chrome.storage.local.remove('site:'+host)
  await refresh()
}
function render() {
  el('sites').replaceChildren()
  for (const {host,route,auto,allowed} of sites) {
    if (!(host+' '+exitLabel(route)).toLowerCase().includes(el('search').value.toLowerCase())) continue
    const mode = !auto ? 'Suggested only' : allowed ? 'Automatic' : 'Access missing, visits may go direct'
    const actions = {Edit:()=>edit(host,route)}
    if (auto) actions.Pause = () => disable(host,false)
    else actions.Enable = () => enable(host,route)
    actions.Forget = () => disable(host,true)
    row('sites',host,mode+' · '+exitLabel(route)+(exits.includes(route)?'':' · Exit unavailable'),actions)
  }
  if (!el('sites').children.length) el('sites').textContent = sites.length ? 'No matches.' : 'No saved sites yet.'
}
el('search').oninput = render
async function refresh() {
  const saved = await chrome.storage.local.get(null)
  const hosts = new Set(Object.keys(saved).filter(k=>/^(site|auto):/.test(k)).map(k=>k.slice(5)))
  sites = await Promise.all([...hosts].sort().map(async host => {
    const auto = saved['auto:'+host]
    return {host,auto,route:auto?.route || saved['site:'+host],allowed:!!auto && await chrome.permissions.contains(origins(host))}
  }))
  render()
}
async function enable(host,route) {
  try {
    if (!exits.includes(route)) return status('Choose an available exit first.',true)
    if (!await chrome.permissions.request(origins(host))) return status('Site access declined. No change made.',true)
    const result = await send({action:'update',automatic:true,host,route})
    if (!result.ok) return status(result.error,true)
    status('Automatic routing enabled for '+host+'.')
    await refresh()
  } catch {status('Chrome could not grant access to that hostname.',true)}
}
document.querySelector('form').onsubmit = event => {
  event.preventDefault()
  try {
    const input = el('host').value.trim()
    const u = new URL(input.includes('://')?input:'https://'+input)
    if (!/^https?:$/.test(u.protocol) || !/^[a-z0-9.-]+$/.test(u.hostname) || u.username || u.password) throw Error()
    enable(u.hostname.replace(/\.$/,''),el('route').value)
  } catch {status('Enter an exact hostname, such as www.example.com.',true)}
}
async function sessions() {
  const list = await send({action:'running'})
  el('sessions').replaceChildren()
  for (const s of list) row('sessions',s.name,s.tabs+' routed tab(s) \u00b7 '+(s.location ? 'Last verified in '+s.location : 'Disconnected. Reopen the route.'))
  if (!list.length) el('sessions').textContent = 'No active routes.'
}
async function init() {
  const result = await send({})
  exits = result.routes || []
  el('route').replaceChildren(...exitOptions(exits))
  for (const route of exits) {
    row('exits',exitLabel(route),'Mullvad WireGuard',{Test:async sub => {
      sub.textContent = 'Checking the exit…'
      const result = await send({route,test:true})
      sub.textContent = result.location || result.error
    }})
  }
  if (!exits.length) {
    el('save').disabled = true
    el('exits').textContent = result.error || 'Connect Mullvad to load your countries.'
  }
  if (params.has('host')) edit(params.get('host'),params.get('route'))
  await refresh()
  await sessions()
  window.addEventListener('focus',refresh)
  setInterval(sessions,4000)
}
init().catch(()=>status('Could not load your routes. Reopen this page.',true))
