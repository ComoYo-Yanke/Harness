import {test} from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {linkSync,mkdirSync,symlinkSync,writeFileSync} from 'node:fs'
import {temp,fixture} from './fixture.mjs'
import {calculate,coreTools,runTool} from '../lib/tools.mjs'
import {readEvents} from '../lib/model.mjs'
import {createWorkspace} from '../lib/workspace.mjs'
import {catalog,skillPlugin} from '../plugins/catalog.mjs'
import {openStore} from '../lib/store.mjs'

test('arithmetic parses precedence and refuses code',()=>{
  assert.equal(calculate('1.2e2 / (3+2) + 2^3^2'), '536')
  assert.equal(calculate('-2^2 + 9 % 4'), '-3')
  for(const expr of ['3/0','(1+1','process.exit()','NaN','1 +','2**3','1 2']) assert.throws(()=>calculate(expr))
})

test('workspace scope, hard links, nested directories, write permissions',async t=>{
  const dir=temp()
  t.after(()=>dir.remove())
  const ws=createWorkspace(join(dir.root,'workspace'))
  for(const path of ['../a','D:\\keys','foo/./x','a:stream','/root','.env','a/.private','secrets.pem','CON','x.','node_modules/test'])
    assert.throws(()=>ws.write(path,'test'))
  const tools=coreTools(ws)
  const call={name:'write_file',input:{path:'docs/note.md',content:'第一行\nTEST'}}
  assert.ok((await runTool(tools,call,()=>false)).failed)
  assert.equal(ws.list().length,0)
  assert.equal((await runTool(tools,call,()=>true)).failed,undefined)
  assert.equal(ws.read(call.input.path),call.input.content)
  assert.throws(()=>ws.write(call.input.path,'collision'))
  assert.match(ws.search('test'),/docs\/note.md:2/)
  const outside=join(dir.root,'private.txt')
  writeFileSync(outside,'private')
  linkSync(outside,join(ws.root,'linked.txt'))
  assert.throws(()=>ws.read('linked.txt'))
  mkdirSync(join(dir.root,'private'))
  symlinkSync(join(dir.root,'private'),join(ws.root,'outside'),'junction')
  assert.throws(()=>ws.write('outside/file.txt','bad'))
  assert.ok((await runTool([],call,()=>true)).failed)
})

test('real plugin functions and persistent install, disable, remove, data-only skill',async t=>{
  const dir=temp()
  const ws=createWorkspace(join(dir.root,'ws'))
  ws.write('demo.csv','分类,收入\n"手机,电子",12\n电脑,34')
  const items=catalog(ws)
  const invoke=(name,input)=>items.find(x=>x.name===name).run(input)
  assert.equal(JSON.parse(invoke('csv_summary',{path:'demo.csv'})).列统计[1].合计,46)
  assert.equal(invoke('unit_convert',{amount:'2',from:'km',to:'m'}),'2000 m')
  assert.equal(invoke('json_format',{json:'{"list":[42]}',field:'list.0'}),'42')
  assert.equal(JSON.parse(invoke('text_stats',{text:'你好吗 Hello'})).汉字,3)
  const file=join(dir.root,'store.db')
  const store=openStore(file,coreTools(ws),items)
  const definition={type:'skill',id:'test',name:'test',description:'test',instructions:'test guide'}
  assert.throws(()=>skillPlugin({...definition,id:'../oops'}))
  store.change({action:'import',definition})
  store.change({action:'install',name:'csv_summary'})
  store.change({action:'disable',name:'read_file'})
  store.close()
  const next=openStore(file,coreTools(ws),items)
  t.after(()=>{next.close();dir.remove()})
  assert.equal(next.registry().plugins.filter(t=>t.enabled).length,2)
  assert.equal(next.registry().plugins.find(t=>t.custom).run(),'test guide')
  assert.ok(!next.registry().tools.find(t=>t.name==='read_file').enabled)
  next.change({action:'remove',name:'skill_test'})
  next.change({action:'disable',name:'csv_summary'})
  assert.ok(!next.registry().plugins.some(t=>t.enabled||t.custom))
})

test('stream rebuilds split UTF-8, JSON and private blocks, rejects truncation',async()=>{
  const parts=[
    {type:'message_start',message:{usage:{input_tokens:30}}},
    {type:'content_block_start',index:0,content_block:{type:'thinking',thinking:''}},
    {type:'content_block_delta',index:0,delta:{type:'thinking_delta',thinking:'hidden'}},
    {type:'content_block_delta',index:0,delta:{type:'signature_delta',signature:'sig'}},
    {type:'content_block_start',index:1,content_block:{type:'text',text:''}},
    {type:'content_block_delta',index:1,delta:{type:'text_delta',text:'答案'}},
    {type:'content_block_start',index:2,content_block:{type:'tool_use',input:{},id:'1',name:'test'}},
    ...['{"k":','"中文"}'].map(partial_json=>({type:'content_block_delta',index:2,delta:{type:'input_json_delta',partial_json}})),
    {type:'message_delta',delta:{stop_reason:'tool_use'},usage:{output_tokens:4}},
    {type:'message_stop'}
  ]
  const raw=Buffer.from(parts.map(p=>'data: '+JSON.stringify(p)+'\r\n\r\n').join(''))
  const stream=new ReadableStream({start(c){for(let i=0;i<raw.length;i+=5)c.enqueue(raw.slice(i,i+5));c.close()}})
  const visible=[]
  const result=await readEvents(stream,s=>visible.push(s))
  assert.deepEqual(visible,['答案'])
  assert.deepEqual(result.content[2].input,{k:'中文'})
  assert.equal(result.content[0].signature,'sig')
  assert.equal(result.usage.input_tokens,30)
  await assert.rejects(()=>readEvents(new Response('data: {"type":"ping"}\n').body,()=>{}),/提前/)
})

test('loopback API boundaries, plugin call loop, history, tool-free chat',async t=>{
  const app=await fixture(body=>body.messages.length===1?[
    {type:'tool_use',name:'text_stats',id:'call_1',input:{text:'哈喽'}},
    {type:'tool_use',name:'calculate',id:'call_2',input:{expression:'1+1'}}
  ]:[{type:'text',text:'结果为 2'}])
  t.after(()=>app.close())
  assert.equal((await app.request('state',undefined,{origin:'https://untrusted.example'})).status,403)
  assert.equal((await fetch(app.url+'/api/state')).status,403)
  assert.equal((await fetch(app.url+'/.harness/local.db')).status,403)
  assert.ok(!JSON.stringify(await app.api('state')).includes('mock-secret'))
  await app.api('tools',{action:'install',name:'text_stats'})
  const res=await app.request('run',{prompt:'count this',files:[{name:'test.txt',text:'Hi'}],thinking:true})
  const events=(await res.text()).trim().split('\n').map(line=>JSON.parse(line))
  assert.equal(events.at(-1).type,'finish')
  const id=events[0].id
  assert.equal(app.calls[0].tools.length,12)
  assert.match(app.calls[0].messages[0].content,/test.txt/)
  assert.equal(app.calls[0].thinking.type,'enabled')
  const feedback=app.calls[1].messages.at(-1).content
  assert.equal(feedback[1].tool_use_id,'call_2')
  assert.equal(feedback[1].content,'2')
  assert.equal(JSON.parse(feedback[0].content).汉字,2)
  assert.equal((await app.api('chat?id='+id)).turns[0].tokens,58)
  await (await app.request('run',{id,prompt:'再试',files:[],tools:false})).text()
  assert.equal(app.calls[2].tools,undefined)
  assert.equal(app.calls[2].messages[1].content,'结果为 2')
  await app.api('rename',{id,title:'我的测试'})
  assert.equal((await app.api('chats?q=count'))[0].title,'我的测试')
  assert.equal((await app.api('chats?q=结果'))[0].id,id)
  assert.equal((await app.api('chats?q=prompt')).length,0)
  await app.api('delete',{id})
  assert.equal((await app.api('state')).chats.length,0)
})
