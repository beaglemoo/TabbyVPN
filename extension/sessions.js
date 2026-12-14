// One native port per exit. A tab owns a route until it closes. Chrome
// applies the resulting hostname selection across the regular profile.
const bridge = 'app.tabbyvpn.bridge'
const sessions = new Map()
const owners = new Map()
const settings = chrome.proxy.settings
const scope = 'regular_only'
const dnr = chrome.declarativeNetRequest
let changes = Promise.resolve()
function serial(task) {
  const result = changes.then(task)
  changes = result.catch(() => {})
  return result
}
function siteHost(url) {
  const u = new URL(url)
  const host = u.hostname.replace(/\.$/,'')
  if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.href.length >= 8192 ||
      !/^[a-z0-9.-]+\.[a-z][a-z0-9-]*$/.test(host) || host.endsWith('.localhost') || host.includes('..')) {
    throw Error('Use a public HTTP or HTTPS hostname without credentials.')
  }
  return host
}
function activeSites() {
  const sites = new Map()
  for (const [tabId, group] of owners) {
    for (const [host, route] of group) {
      if (!sites.has(host)) sites.set(host,{host,route,ids:[]})
      sites.get(host).ids.push(tabId)
    }
  }
  return [...sites.values()]
}
function pac(sites) {
  const lines = sites.map(({host,route}) => {
    const port = sessions.get(route)?.port
    // A dropped helper must not turn a routed hostname into DIRECT.
    const proxy = 'SOCKS5 127.0.0.1:' + (port || 1)
    return 'if(host===' + JSON.stringify(host) + ')return ' + JSON.stringify(proxy) + ';'
  })
  return 'function FindProxyForURL(url,host){host=host.toLowerCase().replace(/\\.$/,"");' + lines.join('') + 'return "DIRECT";}'
}
function controlsRoutes(state, sites) {
  const config = state?.value
  return state?.levelOfControl === 'controlled_by_this_extension' &&
    config?.mode === 'pac_script' && config.pacScript?.mandatory === true &&
    config.pacScript.data === pac(sites)
}
async function applySites() {
  const sites = activeSites()
  const state = await settings.get({incognito:false})
  const ours = state.levelOfControl === 'controlled_by_this_extension'
  if (sites.length) {
    if (!ours && (state.levelOfControl !== 'controllable_by_this_extension' ||
        !['system','direct'].includes(state.value.mode))) {
      throw Error('Chrome already has a managed proxy or another proxy extension. No route opened.')
    }
    const data = pac(sites)
    await settings.set({scope,value:{mode:'pac_script',pacScript:{data,mandatory:true}}})
    const current = await settings.get({incognito:false})
    if (!controlsRoutes(current,sites)) {
      throw Error('Chrome did not apply the site proxy. No route opened.')
    }
  } else if (ours) {
    await settings.clear({scope})
  }
  // Exempt only the owner tabs from the automatic handoff redirect.
  const saved = sites.length ? await chrome.storage.local.get(sites.map(site=>'auto:'+site.host)) : {}
  const rules = sites.filter(site=>saved['auto:'+site.host]).map(({host,ids},index)=>({
    id:1000000+index,priority:3,action:{type:'allow'},
    condition:{tabIds:ids,resourceTypes:['main_frame'],requestMethods:['get'],
      regexFilter:'^https?://' + host.replaceAll('.', '\\.') + '\\.?(:[0-9]+)?/.*'}
  }))
  const previous = await dnr.getSessionRules()
  if (rules.length || previous.length) await dnr.updateSessionRules({removeRuleIds:previous.map(r=>r.id),addRules:rules})
  await chrome.storage.session.set({owners:[...owners].map(([id,group])=>[id,[...group]])})
  await refreshBadges()
}

// The badge describes the hostname rule, never a guarantee about individual requests.
async function tabStatus(tab) {
  const none = {badge:'',title:'No TabbyVPN route',detail:'Open a regular web page to check its hostname.'}
  if (!tab || tab.incognito) return none
  let host
  try { host = siteHost(tab.pendingUrl || tab.url) } catch { return none }
  const sites = activeSites()
  const site = sites.find(s=>s.host===host)
  if (!site) return {...none,detail:host+' has no active route.'}
  const session = sessions.get(site.route)
  const state = await settings.get({incognito:false}).catch(()=>null)
  if (!controlsRoutes(state,sites) || !session?.port) {
    return {badge:'!',title:'Route unavailable',detail:host+' could not be verified. Reopen the route.'}
  }
  return {badge:'VPN',title:'Mullvad route active',detail:host+' · Last verified in '+session.location}
}
// Runs only in the isolated world of the approved top-level document.
function markTitle(host, enabled) {
  if (location.hostname.replace(/\.$/,'') !== host) return
  const prefix = '[VPN] '
  const marked = document.title.startsWith(prefix)
  if (enabled && !marked && document.title) {
    globalThis.tabbyTitle = true
    document.title = prefix + document.title
  } else if (!enabled && globalThis.tabbyTitle) {
    if (marked) document.title = document.title.slice(prefix.length)
    delete globalThis.tabbyTitle
  }
  return Boolean(globalThis.tabbyTitle && document.title.startsWith(prefix))
}
let badgeUpdates = Promise.resolve()
function refreshBadges() {
  badgeUpdates = badgeUpdates.catch(()=>{}).then(async()=>{
    const prefs = await chrome.storage.local.get(null)
    const saved = await chrome.storage.session.get('marked')
    const previous = new Map(saved.marked || [])
    const marked = new Map()
    const hosts = new Set(previous.values())
    for (const {host} of activeSites()) if (prefs['label:'+host]) hosts.add(host)
    const tabs = await chrome.tabs.query({active:true})
    if (hosts.size) {
      const url = [...hosts].map(host=>'*://'+host+'/*')
      tabs.push(...await chrome.tabs.query({active:false,url}))
    }
    await Promise.allSettled(tabs.map(async tab=>{
      const tabId = tab.id
      let host
      try { host = siteHost(tab.url) } catch {}
      const enabled = host && prefs['label:'+host] && !tab.incognito
      const wasMarked = host && previous.get(tabId) === host
      if (!tab.active && !enabled && !wasMarked) return
      const {badge,title,detail} = await tabStatus(tab)
      const add = Boolean(enabled && badge==='VPN' && !tab.pendingUrl)
      if (add) marked.set(tabId,host)
      if ((add && (!wasMarked || !tab.title?.startsWith('[VPN] '))) || (!add && wasMarked)) {
        await chrome.scripting.executeScript({target:{tabId},injectImmediately:true,func:markTitle,args:[host,add]})
          .catch(()=>{ if (wasMarked) marked.set(tabId,host); else marked.delete(tabId) })
      }
      if (!tab.active) return
      await Promise.all([
        chrome.action.setBadgeBackgroundColor({tabId,color:badge==='!'?'#AB351D':'#007457'}),
        chrome.action.setBadgeText({tabId,text:badge}),
        chrome.action.setTitle({tabId,title:'TabbyVPN — '+title+'\n'+detail})
      ])
    }))
    if (previous.size || marked.size) await chrome.storage.session.set({marked:[...marked]})
  })
  return badgeUpdates.catch(()=>{})
}
chrome.tabs.onActivated.addListener(refreshBadges)
chrome.tabs.onUpdated.addListener((id,change,tab)=>{
  if (change.status==='complete' && !tab.incognito && /^https?:/.test(tab.url || '')) {
    return serial(()=>resumeTab(id)).catch(()=>{}).then(()=>refreshBadges())
  }
  if (change.url || change.status || (change.title && !change.title.startsWith('[VPN] '))) {
    return refreshBadges()
  }
})
settings.onChange.addListener(refreshBadges)
function releaseUnused() {
  const used = new Set(activeSites().map(site=>site.route))
  for (const [name,session] of sessions) {
    if (!used.has(name)) {
      sessions.delete(name)
      session.pipe.disconnect()
    }
  }
}
function openPipe(route) {
  const pipe = chrome.runtime.connectNative(bridge)
  const session = {pipe,port:0}
  sessions.set(route,session)
  pipe.onMessage.addListener(result=>session.receive?.(result))
  pipe.onDisconnect.addListener(()=>{
    void chrome.runtime.lastError
    session.receive?.({error:'The Windows helper disconnected. Check setup and retry.'})
    if (sessions.get(route) !== session) return
    sessions.delete(route)
    serial(applySites)
  })
  return session
}
async function verifyExit(route) {
  const session = sessions.get(route) || openPipe(route)
  const result = await new Promise((resolve,reject)=>{
    const timeout = setTimeout(()=>{
      session.receive = null
      sessions.delete(route)
      session.pipe.disconnect()
      serial(applySites)
      reject(Error('The Windows helper timed out. Retry the site.'))
    },20000)
    session.receive = reply=>{
      clearTimeout(timeout)
      session.receive = null
      resolve(reply)
    }
    try { session.pipe.postMessage({action:'proxy',route}) }
    catch { session.receive({error:'The Windows helper is unavailable.'}) }
  })
  if (result.error) throw Error(result.error)
  if (!Number.isInteger(result.port) || result.port < 1024 || result.port > 65535 || !result.location) {
    throw Error('Install the matching TabbyVPN Windows helper before opening a tab.')
  }
  if (sessions.get(route)!==session) throw Error('The verified proxy disconnected.')
  session.port = result.port
  session.location = result.location
  return result
}
async function routeTab(msg, sender, automatic = false) {
  if (!msg.checkOnly) siteHost(msg.url)
  if (sender.tab?.incognito || sender.incognito) throw Error('Use a regular Chrome window.')
  const windowId = sender.tab?.windowId ?? msg.windowId
  if (!Number.isInteger(windowId) || windowId < 0 || (await chrome.windows.get(windowId)).incognito) {
    throw Error('Open TabbyVPN in a regular Chrome window.')
  }
  let tab
  let previous
  let host
  try {
    const result = await verifyExit(msg.route)
    const target = msg.checkOnly ? (result.endpoint === 'https://ipv6.am.i.mullvad.net/json'
      ? 'https://ipv6.am.i.mullvad.net/json' : 'https://am.i.mullvad.net/json') : msg.url
    host = siteHost(target)
    if (activeSites().some(site=>site.host===host && site.route!==msg.route)) {
      throw Error('This hostname already has a different exit. Close its routed tabs before switching.')
    }
    tab = automatic ? await chrome.tabs.get(sender.tab.id) :
      await chrome.tabs.create({windowId,url:'about:blank',active:false})
    if (msg.resume && (tab.incognito || tab.discarded || tab.pendingUrl || siteHost(tab.url)!==host)) {
      tab = null
      throw Error('The tab changed during verification.')
    }
    previous = owners.get(tab.id)
    owners.set(tab.id,new Map(previous).set(host,msg.route))
    await applySites()
    // Proxy ownership can change during asynchronous rule and badge updates.
    if (automatic && !await chrome.permissions.contains({origins:['*://'+host+'/*']})) {
      throw Error('Site access changed. No navigation started.')
    }
    const current = await settings.get({incognito:false})
    if (!sessions.get(msg.route)?.port || !controlsRoutes(current,activeSites())) {
      throw Error('Chrome lost the verified proxy before navigation. Retry the route.')
    }
    if (!automatic) await chrome.tabs.update(tab.id,{url:target,active:true})
    if (!automatic) await refreshBadges()
    return {open:true,location:result.location}
  } catch (error) {
    if (tab) {
      if (previous) owners.set(tab.id,previous)
      else owners.delete(tab.id)
      if (!automatic) await chrome.tabs.remove(tab.id).catch(()=>{})
    }
    await applySites().catch(()=>{})
    throw error
  } finally { releaseUnused() }
}
function connectionCounts() {
  const live = activeSites().filter(site=>sessions.get(site.route)?.port)
  return {connections:new Set(live.map(site=>site.route)).size,sites:live.length}
}
function running() {
  return activeSites().map(({host,route,ids})=>({
    name:host,route,tabs:ids.length,location:sessions.get(route)?.location
  }))
}
function removeOwner(id,replacement) {
  return serial(async()=>{
    if (!owners.has(id)) return
    if (replacement!==undefined) owners.set(replacement,owners.get(id))
    owners.delete(id)
    try { await applySites() } finally { releaseUnused() }
  })
}
chrome.tabs.onRemoved.addListener(id=>removeOwner(id))
chrome.tabs.onReplaced.addListener((added,removed)=>removeOwner(removed,added))
// Restored pages may already be cached and skip the network redirect.
// Attach only approved automatic rules, without reloading or replaying a form.
async function resumeTab(id,expectedHost) {
  const tab = await chrome.tabs.get(id)
  if (tab.incognito || tab.discarded || tab.pendingUrl || !tab.url) return
  let host
  try { host = siteHost(tab.url) } catch { return }
  if (expectedHost && host!==expectedHost) return
  const key = 'auto:'+host
  const rule = (await chrome.storage.local.get(key))[key]
  if (!rule?.route || owners.get(id)?.get(host)===rule.route && sessions.get(rule.route)?.port) return
  if (!await chrome.permissions.contains({origins:['*://'+host+'/*']})) return
  await routeTab({url:tab.url,route:rule.route,resume:true},{tab},true)
}
async function restoreRules() {
  await applySites()
  const saved = await chrome.storage.local.get(null)
  const url = Object.keys(saved).filter(k=>k.startsWith('auto:')).map(k=>'*://'+k.slice(5)+'/*')
  if (!url.length) return
  for (const tab of await chrome.tabs.query({url})) {
    await resumeTab(tab.id).catch(()=>{})
  }
}
chrome.runtime.onStartup.addListener(()=>serial(restoreRules))
chrome.runtime.onInstalled.addListener(info=>{
  if (info.reason==='install') chrome.tabs.create({url:chrome.runtime.getURL('account.html')})
  return serial(restoreRules)
})
serial(async()=>{
  const saved = await chrome.storage.session.get('owners')
  for (const [id,group] of saved.owners || []) {
    if (await chrome.tabs.get(id).catch(()=>null)) owners.set(id,new Map(group))
  }
  await applySites()
})
