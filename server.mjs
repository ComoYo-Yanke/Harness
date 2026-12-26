import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'
import { mkdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createWorkspace } from './lib/workspace.mjs'
import { coreTools } from './lib/tools.mjs'
import { catalog } from './plugins/catalog.mjs'
import { openStore } from './lib/store.mjs'
import { configuration, officialConfig, findClaude } from './lib/model.mjs'
import { execute } from './lib/agent.mjs'
import { beginTurn, applyEvent } from './lib/turn.mjs'

const base = fileURLToPath(new URL('.',import.meta.url))
const assets = {'/':['index.html','text/html'], '/main.css':['main.css','text/css'],
  '/main.js':['main.js','text/javascript'], '/whale.png':['whale.png','image/png'],
  '/mark.svg':['mark.svg','image/svg+xml'], '/review.json':['review.json','application/json']}

async function readBody(req) {
  let size = 0
  const data = []
  for await (const chunk of req) {
    if ((size += chunk.length)>1024*1024) throw Error('请求太大')
    data.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(data).toString('utf8')) } catch { throw Error('请求格式无效') }
}

function validateTurn(data) {
  if (typeof data.prompt !== 'string' || data.prompt.length>40000 || !Array.isArray(data.files) || data.files.length>5)
    throw Error('消息最多 40000 字，可附加 5 个文件')
  if (!data.prompt.trim() && !data.files.length) throw Error('请输入消息')
  if (data.files.some(f=>typeof f.name !== 'string' || typeof f.text !== 'string' || f.name.length>255)
    || data.files.reduce((n,f)=>n+f.text.length,0)>80000) throw Error('附件总计最多 80000 字')
}

export function harness({root=base, config=configuration(), claude=findClaude()}={}) {
  const state = join(root,'.harness')
  mkdirSync(state,{recursive:true})
  const workspace = createWorkspace(join(root,'workspace'))
  const defaultRoot=workspace.root
  const store = openStore(join(state,'local.db'),memory=>coreTools(workspace,memory.enabled()?memory:null),catalog(workspace))
  const savedRoot=store.preference('workspace')
  if(savedRoot){
    try{Object.assign(workspace,createWorkspace(savedRoot,true))}
    catch{console.warn('上次的工作目录不可用，已恢复默认目录')}
  }
  const pending = new Map(), busy = new Map()
  let connection = config

  function status() {
    const {tools,plugins} = store.registry()
    const describe = ({name,title,description,enabled,installed,approval,custom})=>
      ({name,title,description,enabled,installed,approval:!!approval,custom})
    return { model:connection.model,source:connection.source,connected:!!connection.key,
      temporary:config!==connection,claude:!!claude, workspace:workspace.root,defaultRoot,
      memoryEnabled:store.memory.enabled(),memories:store.memory.notes(),
      tools:tools.map(describe),plugins:plugins.map(describe),chats:store.list() }
  }

  async function stream(data,res) {
    if(data.client!==2)throw Error('Harness 已升级，请刷新页面后再发送')
    validateTurn(data)
    if (!connection.key) throw Error('请在设置中配置 DeepSeek API Key')
    const id = data.id || randomUUID()
    if (busy.has(id)) throw Error('此对话正在生成回复')
    const previous = data.id ? store.chat(id).turns : []
    const turn = beginTurn({prompt:data.prompt,files:data.files.map(({name,text})=>({name,text})),
      model:connection.model,guide:!!data.guide,thinking:!!data.thinking})
    const controller = new AbortController()
    const signal = controller.signal
    busy.set(id,controller)
    res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8'})
    res.on('close',()=>controller.abort())
    function emit(event) {
      applyEvent(turn,event)
      if (!res.destroyed) res.write(JSON.stringify(event)+'\n')
    }
    function ask(call) {
      signal.throwIfAborted()
      const token = randomUUID()
      emit({type:'approval',token,id:call.id,root:workspace.root})
      return new Promise(resolve=>{
        const finish = allowed=>{
          clearTimeout(timer)
          pending.delete(token)
          signal.removeEventListener('abort',cancel)
          resolve(allowed && !signal.aborted)
        }
        const cancel = ()=>finish(false)
        const timer = setTimeout(cancel,120000)
        pending.set(token,finish)
        signal.addEventListener('abort',cancel,{once:true})
      })
    }
    try {
      emit({type:'start',id})
      const {tools,plugins} = store.registry()
      const active = data.tools === false ? [] : [...tools,...plugins].filter(t=>t.enabled)
      const memory=store.memory.context(id)
      await execute({turn,previous,config:connection,claude,cwd:state,tools:active,emit,ask,signal,
        chat:id,memory,workspace:workspace.root})
    } catch (error) {
      emit({type:'error',message:signal.aborted ? '已停止生成' : error instanceof SyntaxError || error.code ? '模型响应异常，请重试' : error.message})
    } finally {
      busy.delete(id)
      try { store.save(id,turn) } catch { emit({type:'error',message:'对话未能保存，请检查本地存储'}) }
      emit({type:'finish'})
      res.end()
    }
  }

  const server = createServer(async(req,res)=>{
    const send = (body,code=200)=>{
      res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'})
      res.end(JSON.stringify(body))
    }
    const port = server.address().port
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('Cache-Control','no-store')
    const host = req.headers.host
    if (![`127.0.0.1:${port}`,`localhost:${port}`].includes(host)
      || (req.headers.origin && req.headers.origin !== 'http://'+host)) return send({error:'禁止跨站请求'},403)
    try {
      const url = new URL(req.url,'http://'+host)
      const path = url.pathname
      if (req.method==='GET' && Object.hasOwn(assets,path)) {
        const [file,mime] = assets[path]
        const data = readFileSync(join(base,'dist',file))
        res.writeHead(200,{'Content-Type':mime})
        return res.end(data)
      }
      if (req.headers['x-harness']!=='local') return send({error:'仅限本机应用访问'},403)
      const query = key=>url.searchParams.get(key) || ''
      if (req.method==='GET') {
        if (path==='/api/health') return send({service:'harness-local'})
        if (path==='/api/state') return send(status())
        if (path==='/api/chats') return send(store.search(query('q')))
        if (path==='/api/chat') return send(store.chat(query('id')))
        if (path==='/api/files') return send(workspace.list(query('path')))
        if (path==='/api/file') return send({text:workspace.read(query('path'))})
      }
      if (req.method==='POST' && req.headers['content-type']==='application/json') {
        const data = await readBody(req)
        if (path==='/api/run') return await stream(data,res)
        if (path==='/api/approve') {
          const finish = pending.get(data.token)
          if (!finish) throw Error('此请求已失效')
          finish(data.allow===true)
          return send({ok:true})
        }
        if (path==='/api/stop') { busy.get(data.id)?.abort(); return send({ok:true}) }
        if (path==='/api/upload') {
          workspace.write(data.name,data.text)
          return send({ok:true})
        }
        if (path==='/api/workspace') {
          if(busy.size)throw Error('请等当前任务完成后再切换目录')
          const next=createWorkspace(data.reset?defaultRoot:data.path,true)
          store.setPreference('workspace',next.root)
          Object.assign(workspace,next)
        } else if(path==='/api/memory'){
          if(data.action==='toggle')store.setPreference('memory',data.enabled===true?'on':'off')
          else if(data.action==='add')store.memory.add(data.text)
          else if(data.action==='remove')store.memory.remove(data.id)
          else throw Error('未知记忆操作')
        } else if (path==='/api/connection') {
          connection = data.reset ? config : officialConfig(data.key,data.model)
        } else if (path==='/api/tools') store.change(data)
        else if (path==='/api/delete' || path==='/api/rename') {
          if (busy.has(data.id)) throw Error('请先停止生成')
          if (path==='/api/delete') store.remove(data.id)
          else if (data.title?.trim()) store.rename(data.id,data.title.trim().slice(0,80))
          else throw Error('标题不能为空')
        } else return send({error:'接口不存在'},404)
        return send(status())
      }
      send({error:'未找到资源'},404)
    } catch (error) {
      if (res.headersSent) return res.end()
      send({error:error.code || error instanceof TypeError ? '操作失败，请检查参数或本机文件权限' : error.message},400)
    }
  })
  server.on('close',()=>store.close())
  return server
}

if (resolve(process.argv[1] || '')===fileURLToPath(import.meta.url)) {
  process.chdir(base)
  const port = Number(process.env.PORT || 3210)
  if (!Number.isInteger(port) || port<1 || port>65535) throw Error('PORT 端口号无效')
  const url = 'http://127.0.0.1:'+port
  function ready() {
    console.log('Harness  '+url)
    if (process.argv.includes('--open') && process.platform==='win32') {
      const browser = spawn('explorer.exe',[url],{windowsHide:true,stdio:'ignore'})
      browser.on('error',()=>console.warn('请在浏览器中打开上述地址'))
      browser.unref()
    }
  }
  const online = await fetch(url+'/api/health',{headers:{'x-harness':'local'},
    redirect:'error', signal:AbortSignal.timeout(1500)}).then(r=>r.json()).catch(()=>null)
  if (online?.service==='harness-local') ready()
  else {
    await import('./build.mjs')
    const server = harness()
    server.on('error',error=>{
      console.error(error.code==='EADDRINUSE' ? '端口已占用，请修改 PORT 后重试' : error.message)
      process.exitCode=1
    })
    server.listen(port,'127.0.0.1',ready)
  }
}
