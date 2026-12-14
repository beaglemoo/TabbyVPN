// Offline integration tests. No installed browsers or native hosts are used.
const {test} = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const fs = require('node:fs')
function harness(previous) {
  const event = () => ({addListener(cb) { this.fire = cb }})
  const db = () => {
    const data = {}
    return {get:async()=>data,set:async values=>Object.assign(data,values),remove:async key=>delete data[key]}
  }
  const h = {log:[],ports:[],state:{levelOfControl:'controllable_by_this_extension',value:{mode:'system'}},tabs:new Map(),rules:previous?.rules || [],session:[]}
  h.badges=new Map()
  h.titles=new Map()
  let id = 40
  const chrome = {
    proxy:{settings:{onChange:event(),
      get:async()=>h.state,
      set:async({scope,value})=>{
        assert.equal(scope,'regular_only')
        assert.equal(value.pacScript.mandatory,true)
        h.log.push('proxy')
        h.state={levelOfControl:'controlled_by_this_extension',value}
      },
      clear:async({scope})=>{
        assert.equal(scope,'regular_only')
        h.state={levelOfControl:'controllable_by_this_extension',value:{mode:'system'}}
      }
    }},
    storage:{session:db(),local:previous?.chrome.storage.local || db()},
    action:{
      setBadgeText:async({tabId,text})=>h.badges.set(tabId,text),
      setTitle:async({tabId,title})=>h.titles.set(tabId,title),
      setBadgeBackgroundColor:async()=>{}
    },
    scripting:{executeScript:async({target,func,args})=>{
      const tab=h.tabs.get(target.tabId)
      tab.world ||= vm.createContext({document:tab,location:new URL(tab.url)})
      return [{result:vm.runInContext('('+func.toString()+')(...'+JSON.stringify(args)+')',tab.world)}]
    }},
    permissions:{contains:async()=>true,remove:async()=>true},
    declarativeNetRequest:{
      getSessionRules:async()=>h.session,
      updateSessionRules:async({addRules})=>{h.session=addRules},
      getDynamicRules:async()=>h.rules,
      updateDynamicRules:async({addRules})=>{h.rules=addRules || []}
    },
    windows:{get:async id=>({id,incognito:id===99})},
    tabs:{
      onActivated:event(),onUpdated:event(),
      query:async({active})=>[...h.tabs.values()].filter(t=>active===undefined || !!t.active===active),
      onRemoved:event(),onReplaced:event(),
      create:async opts=>{
        assert.equal(opts.url,'about:blank')
        const tab = {...opts,title:'',id:++id}
        h.tabs.set(tab.id,tab)
        return tab
      },
      get:async id=>{if(!h.tabs.has(id))throw Error('Missing tab');return h.tabs.get(id)},
      remove:async id=>h.tabs.delete(id),
      update:async(id,opts)=>{
        h.log.push('navigate')
        if(h.fail)throw Error('Tab closed')
        Object.assign(h.tabs.get(id),opts)
      }
    },
    runtime:{id:"test",
      onMessage:event(),onStartup:event(),onInstalled:event(),
      getURL:page=>'chrome-extension://test/'+page,
      connectNative:()=>{
        const pipe={onMessage:event(),onDisconnect:event(),disconnect(){this.closed=true},
          postMessage(msg){
            assert.deepEqual(Object.keys(msg).sort(),['action','route'])
            assert.equal(msg.action,'proxy')
            this.onMessage.fire(h.result || {port:41000+h.ports.indexOf(this),location:'Verified',endpoint:'https://am.i.mullvad.net/json'})
          }}
        h.ports.push(pipe)
        return pipe
      }
    }
  }
  const context=vm.createContext({chrome,URL,setTimeout,clearTimeout,crypto:require('node:crypto').webcrypto})
  const load=name=>vm.runInContext(fs.readFileSync('extension/'+name,'utf8'),context)
  context.importScripts=load
  load('worker.js')
  h.send=(msg,page='popup.html',sender={})=>new Promise(resolve=>chrome.runtime.onMessage.fire(msg,{id:'test',url:chrome.runtime.getURL(page),...sender},resolve))
  h.open=(route='@UK',url='https://example.com/x')=>h.send({route,url,windowId:14})
  h.close=async id=>{h.tabs.delete(id);await chrome.tabs.onRemoved.fire(id)}
  h.pac=host=>vm.runInNewContext(h.state.value.pacScript.data+';FindProxyForURL("",host)',{host})
  h.chrome=chrome
  return h
}

test('manual route opens in the originating window and matches exact hostname only',async()=>{
 const h=harness()
 assert.ok((await h.open()).open)
 assert.equal(h.tabs.get(41).windowId,14)
 assert.equal(h.tabs.get(41).url,'https://example.com/x')
 assert.deepEqual(h.log,['proxy','navigate'])
 assert.equal(h.pac('EXAMPLE.com.'),'SOCKS5 127.0.0.1:41000')
 for(const other of ['www.example.com','example.com.invalid','other.org'])assert.equal(h.pac(other),'DIRECT')
 assert.ok((await h.open()).open)
 assert.match((await h.open('@USA')).error,/different exit/)
 await h.close(41)
 assert.equal(h.badges.get(42),'VPN')
 assert.equal(h.ports[0].closed,undefined)
 await h.close(42)
 assert.equal(h.ports[0].closed,true)
 assert.equal(h.state.value.mode,'system')
})
test('independent hostnames share or split sessions and release ports',async()=>{
 const h=harness()
 await h.open()
 await h.open('@UK','https://other.example')
 await h.open('@USA','https://third.example')
 assert.equal(h.ports.length,2)
 assert.notEqual(h.pac('example.com'),h.pac('third.example'))
 await h.close(41)
 assert.equal(h.pac('example.com'),'DIRECT')
 assert.equal(h.pac('other.example'),'SOCKS5 127.0.0.1:41000')
 await h.close(42)
 assert.equal(h.ports[0].closed,true)
 assert.equal(h.ports[1].closed,undefined)
})
test('saved route resumes in its own tab, only that tab bypasses the handoff',async()=>{
 const h=harness()
 const host='example.com',url='https://example.com/one?q=2'
 assert.ok((await h.send({action:'update',host,route:'@UK',automatic:true},'manage.html')).ok)
 const rule=(await h.chrome.storage.local.get())['auto:'+host]
 const tab={id:5,windowId:17}
 h.tabs.set(5,tab)
 const sender={tab,frameId:0}
 assert.ok((await h.send({url},'handoff.html#wrong/'+url,sender)).error)
 assert.ok((await h.send({url},'handoff.html#'+rule.token+'/'+url,sender)).open)
 assert.equal(h.tabs.size,1)
 assert.equal(h.session[0].condition.tabIds[0],5)
 assert.equal(h.session[0].action.type,'allow')
 await h.close(5)
 assert.equal(h.session.length,0)
})
test('invalid proxy, old helper and failed verification never navigate',async()=>{
 for(const result of [{routes:[]},{error:'offline'},{port:0,location:'X'},{port:'1234; DIRECT',location:'X'}]){
 const h=harness()
 h.result=result
 assert.ok((await h.open()).error)
 assert.equal(h.tabs.size,0)
 assert.equal(h.state.value.mode,'system')
 }
})
test('native disconnect keeps the hostname blocked until its owner closes',async()=>{
 const h=harness()
 await h.open()
 h.ports[0].onDisconnect.fire()
 await h.send({action:'running'})
 assert.equal(h.pac('example.com'),'SOCKS5 127.0.0.1:1')
 assert.equal(h.pac('example.org'),'DIRECT')
 await h.close(41)
 assert.equal(h.state.value.mode,'system')
})
test('failed navigation rolls back, incognito and other proxy controllers are respected',async()=>{
 const h=harness()
 h.fail=true
 assert.ok((await h.open()).error)
 assert.equal(h.tabs.size,0)
 assert.equal(h.state.value.mode,'system')
 assert.ok((await h.send({windowId:99,url:'https://example.com/',route:'UK'})).error)
 h.state={levelOfControl:'controlled_by_other_extensions',value:{mode:'fixed_servers'}}
 assert.ok((await h.open()).error)
 assert.equal(h.state.value.mode,'fixed_servers')
})
test('account check uses the existing window and only the verified hostname',async()=>{
 const h=harness()
 h.result={port:42111,location:'Bucharest',endpoint:'https://ipv6.am.i.mullvad.net/json'}
 assert.ok((await h.send({checkOnly:true,route:'@Romania'},'account.html',{tab:{windowId:27}})).open)
 assert.equal(h.tabs.get(41).windowId,27)
 assert.equal(h.tabs.get(41).url,h.result.endpoint)
 assert.equal(h.pac('ipv6.am.i.mullvad.net'),'SOCKS5 127.0.0.1:42111')
 assert.equal(h.pac('mullvad.net'),'DIRECT')
})

test('badge and popup match the exact Reddit host, including shared tabs and redirects',async()=>{
 const h=harness()
 const url='https://www.reddit.com/r/test'
 h.result={port:41000,location:'Glasgow, UK'}
 await h.open('@UK',url)
 assert.equal(h.badges.get(41),'VPN')
 assert.match(h.titles.get(41),/www.reddit.com.*Glasgow/)
 const shared={id:50,url,active:true}
 h.tabs.set(50,shared)
 await h.chrome.tabs.onActivated.fire({tabId:50})
 assert.equal(h.badges.get(50),'VPN')
 assert.equal((await h.send({action:'tabStatus',tabId:50})).badge,'VPN')
 const owner=h.tabs.get(41)
 owner.url='https://reddit.com/'
 await h.chrome.tabs.onUpdated.fire(41,{url:owner.url},owner)
 assert.equal(h.badges.get(41),'')
 assert.equal(h.badges.get(50),'VPN')
 await h.close(41)
 assert.equal(h.badges.get(50),'')
})
test('lost proxy control and a dropped helper remove green status',async()=>{
 const h=harness()
 await h.open()
 const original=h.state
 h.state={levelOfControl:'controlled_by_other_extensions',value:{mode:'direct'}}
 await h.chrome.proxy.settings.onChange.fire()
 assert.equal(h.badges.get(41),'!')
 h.state=original
 h.ports[0].onDisconnect.fire()
 await h.send({action:'running'})
 assert.equal(h.badges.get(41),'!')
 assert.equal((await h.send({action:'tabStatus',tabId:41})).badge,'!')
})

test('opted-in Reddit titles follow route, dynamic page titles and owner closure',async()=>{
 const h=harness()
 const host='www.reddit.com'
 const url='https://'+host+'/'
 const shared={id:10,url,title:'Reddit',active:false}
 h.tabs.set(10,shared)
 await h.open('@UK',url)
 h.tabs.get(41).title='Reddit'
 assert.equal(shared.title,'Reddit')
 assert.ok((await h.send({action:'label',host,tabId:41,enabled:true})).ok)
 assert.equal(shared.title,'[VPN] Reddit')
 shared.title='New thread'
 await h.chrome.tabs.onUpdated.fire(10,{title:shared.title},shared)
 assert.equal(shared.title,'[VPN] New thread')
 await h.chrome.tabs.onActivated.fire()
 assert.equal(shared.title,'[VPN] New thread')
 await h.close(41)
 assert.equal(shared.title,'New thread')
})
test('title opt-out restores the page title and preserves automatic access',async()=>{
 const h=harness()
 const host='example.com'
 await h.open()
 const tab=h.tabs.get(41)
 tab.title='Example'
 await h.send({action:'update',host,route:'@UK',automatic:true},'manage.html')
 let removed=false
 h.chrome.permissions.remove=async()=>{removed=true}
 await h.send({action:'label',host,tabId:41,enabled:true})
 assert.equal(tab.title,'[VPN] Example')
 await h.send({action:'label',host,enabled:false})
 assert.equal(tab.title,'Example')
 assert.equal(removed,false)
 h.chrome.permissions.contains=async()=>false
 assert.ok((await h.send({action:'label',host,tabId:41,enabled:true})).error)
 assert.equal(tab.title,'Example')
})

test('title access matches the manifest and stale workers are detectable',async()=>{
 const manifest=JSON.parse(fs.readFileSync('extension/manifest.json'))
 assert.deepEqual(manifest.optional_host_permissions,['*://*/*'])
 const h=harness()
 await h.open()
 const status=()=>h.send({action:'tabStatus',tabId:41})
 assert.equal((await status()).canLabel,true)
 delete h.chrome.scripting
 assert.equal((await status()).canLabel,false)
 assert.match((await h.send({action:'label',tabId:41,host:'example.com',enabled:true})).error,/Reload/)
})
test('failed title changes report the cause without saving or breaking routing',async()=>{
 const h=harness()
 await h.open()
 const label=()=>h.send({action:'label',tabId:41,host:'example.com',enabled:true})
 assert.match((await label()).error,/no editable title/)
 h.chrome.scripting.executeScript=async()=>{throw Error('Chrome denied access')}
 assert.match((await label()).error,/Chrome denied access/)
 assert.equal((await h.chrome.storage.local.get())['label:example.com'],undefined)
 assert.equal(h.badges.get(41),'VPN')
 h.tabs.get(41).url='https://other.example/'
 assert.match((await label()).error,/routed page/)
})

const reddit={host:'www.reddit.com',route:'@USA',automatic:true,action:'update',tabId:12}
function restored(h,extra={}) {
 const tab={id:12,windowId:14,url:'https://www.reddit.com/r/test',active:true,...extra}
 h.tabs.set(tab.id,tab)
 return tab
}
test('checkbox saves immediately and a fresh session reconnects a cached Reddit tab',async()=>{
 const first=harness()
 restored(first)
 const reply=await first.send(reddit)
 assert.equal(reply.status.badge,'VPN')
 assert.equal(first.rules.length,2)
 const second=harness(first)
 restored(second)
 await second.chrome.runtime.onStartup.fire()
 assert.equal(second.badges.get(12),'VPN')
 assert.equal((await second.send({action:'running'}))[0].route,'@USA')
 assert.equal(second.pac('reddit.com'),'DIRECT')
 assert.equal(second.tabs.size,1)
 assert.deepEqual(second.log,['proxy'])
 assert.equal(second.ports.length,1)
 await second.chrome.tabs.onUpdated.fire(12,{status:'complete'},second.tabs.get(12))
 assert.equal(second.ports.length,1)
})
test('paused rules, missing permission, private and discarded tabs stay disconnected',async()=>{
 const first=harness()
 await first.send({...reddit,tabId:undefined})
 for(const opts of [{incognito:true},{discarded:true},{denied:true},{url:'https://reddit.com/'}]){
  const h=harness(first)
  const tab=restored(h,opts)
  if(opts.denied) h.chrome.permissions.contains=async()=>false
  await h.chrome.runtime.onStartup.fire()
  assert.equal(h.ports.length,0)
  if(opts.discarded){
   tab.discarded=false
   await h.chrome.tabs.onUpdated.fire(12,{status:'complete'},tab)
   assert.equal(h.badges.get(12),'VPN')
  }
 }
 await first.send({...reddit,automatic:false})
 const paused=harness(first)
 restored(paused)
 await paused.chrome.runtime.onStartup.fire()
 assert.equal(paused.ports.length,0)
 assert.equal((await paused.chrome.storage.local.get())['site:www.reddit.com'],'@USA')
})
test('failed immediate exit check retains rule for next restart without claiming success',async()=>{
 const h=harness()
 restored(h)
 h.result={error:'Exit offline'}
 const reply=await h.send(reddit)
 assert.equal(reply.warning,'Exit offline')
 assert.equal(h.badges.get(12),'')
 const next=harness(h)
 restored(next)
 await next.chrome.runtime.onStartup.fire()
 assert.equal(next.badges.get(12),'VPN')
})
test('popup shows an old suggestion unchecked and persists only an approved checkbox change',async()=>{
 const h=harness()
 restored(h)
 await h.chrome.storage.local.set({'site:www.reddit.com':'@USA'})
 const ui={}
 const element=id=>ui[id] ||= {dataset:{},replaceChildren(){},options:[]}
 h.chrome.runtime.sendMessage=msg=>msg.action?h.send(msg):Promise.resolve({routes:['@USA'],companion:'0.5.0'})
 h.chrome.permissions.request=async()=>false
 const context=vm.createContext({chrome:h.chrome,URL,document:{getElementById:element,querySelector:element},Option:class {constructor(text){this.text=text}}})
 vm.runInContext(fs.readFileSync('extension/locations.js','utf8'),context)
 await vm.runInContext(fs.readFileSync('extension/popup.js','utf8'),context)
 assert.equal(ui.route.value,'@USA')
 assert.equal(ui.remember.checked,false)
 ui.remember.checked=true
 await ui.remember.onchange()
 assert.equal(ui.remember.checked,false)
 assert.equal(h.rules.length,0)
 h.chrome.permissions.request=async()=>true
 ui.remember.checked=true
 await ui.remember.onchange()
 assert.equal(ui.current.dataset.badge,'VPN')
 assert.equal(h.rules.length,2)
 ui.remember.checked=false
 await ui.remember.onchange()
 assert.equal(h.rules.length,0)
})

test('connection counter shares exits, separates sites and excludes dropped pipes',async()=>{
 const h=harness()
 await h.open()
 const counts=async()=>{
   const {connections,sites}=await h.send({action:'tabStatus',tabId:41})
   return [connections,sites]
 }
 await h.open()
 assert.deepEqual(await counts(),[1,1])
 await h.open('@UK','https://other.example')
 assert.deepEqual(await counts(),[1,2])
 await h.open('@USA','https://third.example')
 assert.deepEqual(await counts(),[2,3])
 h.ports[0].onDisconnect.fire()
 assert.deepEqual(await counts(),[1,1])
 await h.close(44)
 assert.deepEqual(await counts(),[0,0])
})
test('device count shows a dated snapshot only for the checked device',()=>{
 const ctx=vm.createContext({})
 vm.runInContext(fs.readFileSync('extension/locations.js','utf8'),ctx)
 const usage={device:'test',count:5,checked:Date.now()}
 assert.match(ctx.slotSummary('test',usage),/^5 \/ 5 Mullvad devices .*Checked/)
 assert.match(ctx.slotSummary('different',usage),/Check account/)
 assert.match(ctx.slotSummary('test'),/Check account/)
})

test('setup opens once on first installation and stays closed on updates',async()=>{
 const h=harness()
 const opened=[]
 h.chrome.tabs.create=async opts=>opened.push(opts.url)
 await h.chrome.runtime.onInstalled.fire({reason:'install'})
 await h.chrome.runtime.onInstalled.fire({reason:'update'})
 assert.deepEqual(opened,['chrome-extension://test/account.html'])
})

test('proxy must still be owned and mandatory after badge updates',async()=>{
 for (const change of ['ownership','mandatory']) {
  const h=harness()
  h.tabs.set(1,{id:1,url:'https://example.org/',active:true})
  h.chrome.action.setTitle=async()=>{
   if(h.state.value.pacScript) {
    if(change==='ownership') h.state.levelOfControl='controlled_by_other_extensions'
    else h.state.value.pacScript.mandatory=false
   }
  }
  assert.match((await h.open()).error,/proxy before navigation/)
  assert.ok(!h.log.includes('navigate'))
  assert.deepEqual([...h.tabs.keys()],[1])
  assert.equal(h.ports[0].closed,true)
 }
})
test('foreign, framed and private senders cannot open a route',async()=>{
 const h=harness()
 for(const sender of [{id:'other'},{frameId:1},{tab:{incognito:true}}]){
  const result=await h.send({url:'https://example.com',route:'@UK',windowId:14},'popup.html',sender)
  assert.match(result.error,/Invalid extension sender/)
 }
 assert.equal(h.ports.length,0)
})
test('automatic handoff requires current site permission',async()=>{
 const h=harness()
 const host='example.com', url='https://example.com/'
 await h.send({action:'update',automatic:true,host,route:'@UK'},'manage.html')
 const rule=(await h.chrome.storage.local.get())['auto:'+host]
 h.chrome.permissions.contains=async()=>false
 const result=await h.send({url},'handoff.html#'+rule.token+'/'+url,{tab:{id:5,windowId:14},frameId:0})
 assert.match(result.error,/site access/)
 assert.equal(h.ports.length,0)
})
