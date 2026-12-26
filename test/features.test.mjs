import {test} from 'node:test'
import assert from 'node:assert/strict'
import {load} from 'cheerio'
import {join} from 'node:path'
import {writeFileSync} from 'node:fs'
import {temp,listen} from './fixture.mjs'
import {publicUrl,publicAddress,extractResults} from '../lib/web.mjs'
import {createWorkspace} from '../lib/workspace.mjs'
import {coreTools,runTool} from '../lib/tools.mjs'
import {runCode} from '../lib/runner.mjs'
import {harness} from '../server.mjs'

test('public search links, address checks and decoded URLs',()=>{
  const url=publicUrl('https://example.org/')
  for(const s of ['file:///secret','http://localhost','http://localhost.','https://[::1]/','http://192.168.1.1','https://u:p@test.com','https://test.org:4444/'])assert.throws(()=>publicUrl(s))
  for(const addr of ['127.0.0.1','192.168.0.1','::1','::ffff:10.0.0.2','169.254.169.254'])assert.equal(publicAddress(addr,url),false)
  const target=Buffer.from(url.href).toString('base64url')
  const doc=load('<li class="b_algo"><h2><a href="/ck/a?u=a1'+target+'">test</a></h2><p>excerpt</p></li>')
  assert.deepEqual(extractResults(doc,'https://www.bing.com/'),[{title:'test',url:url.href,snippet:'excerpt'}])
})

test('denial prevents local execution, external reads and writes, timeout stops processes',async t=>{
  const dir=temp()
  t.after(()=>dir.remove())
  const ws=createWorkspace(join(dir.root,'in'))
  const tools=coreTools(ws)
  const path=join(dir.root,'sample.txt')
  writeFileSync(path,'sample data')
  const run=(name,input,allow)=>runTool(tools,{name,input},()=>allow,new AbortController().signal)
  assert.equal((await run('read_file',{path},false)).failed,true)
  assert.equal((await run('write_file',{path,content:'bad'},false)).failed,true)
  assert.equal((await run('read_file',{path},true)).result,'sample data')
  assert.match((await run('list_files',{path:dir.root},true)).result,/sample.txt/)
  const code='require("node:fs").writeFileSync("blocked","x")'
  assert.equal((await run('run_code',{language:'node',code},false)).failed,true)
  assert.equal(ws.list().length,0)
  await assert.rejects(runCode({language:'node',code:'setInterval(()=>{},200)'},dir.root,null,250),/超时/)
  await assert.rejects(runCode({language:'node',code:'process.exit(3)'},dir.root),/退出码 3/)
})

test('memory, current working directory and opt out persist across restarts',async t=>{
  const dir=temp()
  t.after(()=>dir.remove())
  async function boot(){
    const app=harness({root:dir.root,config:{model:'test'},claude:null})
    const url=await listen(app)
    return {api:async(path='state',data)=>(await fetch(url+'/api/'+path,{method:data?'POST':'GET',
      headers:{'x-harness':'local','content-type':'application/json'},body:JSON.stringify(data)})).json(),
      close:()=>new Promise(resolve=>app.close(resolve))}
  }
  let app=await boot()
  try {
    await app.api('workspace',{path:dir.root})
    await app.api('memory',{action:'add',text:'prefers JS'})
    await app.api('memory',{action:'toggle',enabled:false})
  } finally {await app.close()}
  app=await boot()
  try {
    const state=await app.api()
    assert.equal(state.workspace,dir.root)
    assert.equal(state.memories[0].text,'prefers JS')
    assert.equal(state.memoryEnabled,false)
    assert.ok(!state.tools.some(t=>t.name==='recall_history'))
    assert.equal((await app.api('memory',{action:'remove',id:state.memories[0].id})).memories.length,0)
  } finally{await app.close()}
})
