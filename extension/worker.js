importScripts('sessions.js')
async function update({host, route, automatic, forget}) {
  if (!/^[a-z0-9.-]+$/.test(host) || new URL('https://' + host).hostname !== host) throw Error('Invalid hostname')
  const key = 'auto:' + host
  const existing = (await chrome.storage.local.get(key))[key]
  const removeRuleIds = existing ? [existing.id, existing.id+1] : []
  if (!automatic) {
    await dnr.updateDynamicRules({removeRuleIds})
    await chrome.storage.local.remove(key)
    if (forget) {
      await chrome.storage.local.remove('label:'+host)
      await refreshBadges()
    }
    if ((existing || forget) && !(await chrome.storage.local.get('label:'+host))['label:'+host]) await chrome.permissions.remove({origins:['*://' + host + '/*']}).catch(() => false)
    return
  }
  if (!route || !await chrome.permissions.contains({origins:['*://' + host + '/*']})) throw Error('Site access required')
  const used = new Set((await dnr.getDynamicRules()).map(r => r.id))
  let id = 1
  while (used.has(id) || used.has(id+1)) id += 2
  const regexFilter = '^https?://' + host.replaceAll('.', '\\.') + '\\.?(:[0-9]+)?/.*'
  const condition = {regexFilter,resourceTypes:['main_frame']}
  const token = crypto.randomUUID()
  const regexSubstitution = chrome.runtime.getURL('handoff.html') + '#' + token + '/\\0'
  const addRules = [
    {id, priority:2, action:{type:'redirect',redirect:{regexSubstitution}}, condition:{...condition,requestMethods:['get']}},
    {id:id+1, priority:1, action:{type:'block'}, condition:{...condition,excludedRequestMethods:['get']}}
  ]
  await dnr.updateDynamicRules({removeRuleIds,addRules})
  await chrome.storage.local.set({[key]:{id,route,token},['site:'+host]:route})
}
async function handle(msg, sender) {
  if (sender.id !== chrome.runtime.id || sender.tab?.incognito || (sender.frameId ?? 0)!==0) {
    throw Error('Invalid extension sender.')
  }
  const from = sender.url.split(/[?#]/)[0]
  if (from === chrome.runtime.getURL('handoff.html')) {
    if (sender.frameId !== 0 || !sender.tab || !msg.url) throw Error('Invalid handoff.')
    const key = 'auto:' + siteHost(msg.url)
    const rule = (await chrome.storage.local.get(key))[key]
    if (!rule?.token || sender.url !== from+'#'+rule.token+'/'+msg.url) throw Error('This route has changed. Visit the site again.')
    if (!await chrome.permissions.contains({origins:['*://'+siteHost(msg.url)+'/*']})) {
      throw Error('Restore site access before opening this route.')
    }
    return routeTab({url:msg.url,route:rule.route},sender,true)
  }
  if (from === chrome.runtime.getURL('account.html') && msg.checkOnly) {
    return routeTab({route:msg.route,checkOnly:true},sender)
  }
  if (![chrome.runtime.getURL('popup.html'),chrome.runtime.getURL('manage.html')].includes(from)) throw Error('Invalid extension page.')
  if (msg.action === 'label' && from === chrome.runtime.getURL('popup.html')) {
    const host = msg.host
    if (siteHost('https://'+host) !== host) throw Error('Invalid hostname.')
    const access = {origins:['*://'+host+'/*']}
    const key = 'label:'+host
    if (msg.enabled) {
      if (!await chrome.permissions.contains(access)) throw Error('Site access required.')
      if (!chrome.scripting?.executeScript) throw Error('Reload TabbyVPN at chrome://extensions to enable tab titles.')
      if (!Number.isInteger(msg.tabId)) throw Error('Reopen TabbyVPN on the routed tab.')
      const tab = await chrome.tabs.get(msg.tabId)
      if (tab.pendingUrl || siteHost(tab.url)!==host || (await tabStatus(tab)).badge!=='VPN') {
        throw Error('Wait for the routed page to finish loading and reopen TabbyVPN.')
      }
      const [frame] = await chrome.scripting.executeScript({
        target:{tabId:tab.id},func:markTitle,args:[host,true]
      })
      if (!frame?.result) throw Error('This page has no editable title yet. Refresh the page and retry.')
      await chrome.storage.local.set({[key]:true})
    } else {
      await chrome.storage.local.remove(key)
    }
    await refreshBadges()
    if (!msg.enabled && !(await chrome.storage.local.get('auto:'+host))['auto:'+host]) {
      await chrome.permissions.remove(access)
    }
    return {ok:true}
  }
  if (msg.action === 'tabStatus') {
    return {...await tabStatus(await chrome.tabs.get(msg.tabId)),...connectionCounts(),canLabel:!!chrome.scripting?.executeScript}
  }
  if (msg.action === 'running') return running()
  if (msg.action === 'update') {
    if (siteHost('https://'+msg.host) !== msg.host) throw Error('Invalid hostname.')
    if (msg.automatic && activeSites().some(s=>s.host===msg.host && s.route!==msg.route)) {
      throw Error('Close tabs that started the current route before changing the exit.')
    }
    await update(msg)
    await applySites()
    if (msg.automatic && Number.isInteger(msg.tabId)) {
      try {
        await resumeTab(msg.tabId,msg.host)
        return {ok:true,status:{...await tabStatus(await chrome.tabs.get(msg.tabId)),...connectionCounts()}}
      } catch (error) { return {ok:true,warning:error.message} }
    }
    return {ok:true}
  }
  if (msg.test) {
    try {
      const result = await verifyExit(msg.route)
      if (owners.size) await applySites()
      return {location:result.location}
    } finally { releaseUnused() }
  }
  if (!msg.url) {
    try { return await chrome.runtime.sendNativeMessage(bridge,{}) }
    catch { return {error:'Windows helper unavailable. Check setup and retry.'} }
  }
  return routeTab(msg,sender)
}
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  serial(()=>handle(msg,sender)).then(reply,error=>reply({error:error.message || 'Could not apply the site route.'}))
  return true
})
