import {createServer} from 'node:http'
import {once} from 'node:events'
import {join,resolve} from 'node:path'
import {mkdirSync,mkdtempSync,rmSync} from 'node:fs'
import {harness} from '../server.mjs'

export function temp() {
  const parent = resolve('tmp')
  mkdirSync(parent,{recursive:true})
  const root = mkdtempSync(join(parent,'harness-test-'))
  return {root,remove(){
    if (!root.startsWith(join(parent,'harness-test-'))) throw Error('invalid test path')
    rmSync(root,{recursive:true,force:true,maxRetries:3})
  }}
}

export async function listen(server) {
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  return 'http://127.0.0.1:'+server.address().port
}

export async function fixture(reply) {
  const dir = temp(), calls=[]
  const upstream = createServer(async(req,res)=>{
    let raw=''
    for await (const chunk of req) raw+=chunk
    const body=JSON.parse(raw)
    calls.push(body)
    const content=reply(body)
    if (!content) return // simulate blocked upstream
    res.writeHead(200,{'Content-Type':'application/json'})
    res.end(JSON.stringify({content,usage:{input_tokens:24,output_tokens:5}}))
  })
  const base = await listen(upstream)
  const config={base,model:'deepseek-v4.1-flash-1214',key:'mock-secret',source:'测试'}
  const app = harness({root:dir.root, config,claude:null})
  const url = await listen(app)
  function request(path,data,headers={}) {
    if(path==='run')data={client:2,...data}
    return fetch(url+'/api/'+path,{headers:{'Content-Type':'application/json','x-harness':'local',...headers},
      method:data?'POST':'GET',body:JSON.stringify(data)})
  }
  async function api(path,data) {
    const response=await request(path,data)
    return response.json()
  }
  return {url,api,request,calls,root:dir.root,async close(){
    for(const server of [app,upstream]){
      const stopped=once(server,'close')
      server.close()
      server.closeAllConnections()
      await stopped
    }
    dir.remove()
  }}
}
