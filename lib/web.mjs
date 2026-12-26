import {lookup} from 'node:dns/promises'
import {isIP} from 'node:net'
import {get as httpsGet} from 'node:https'
import {get as httpGet} from 'node:http'
import ip from 'ipaddr.js'
import {loadBuffer,load} from 'cheerio'

const agent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const clean = text=>text.replace(/\s+/g,' ').trim()
const limit = 3*1024*1024

export function publicUrl(input) {
  let url
  try { url=new URL(input) } catch { throw Error('需要完整的 http 或 https 地址') }
  const host=url.hostname.toLowerCase().replace(/\.$/,'')
  if (!['https:','http:'].includes(url.protocol) || url.port || url.username || url.password
    || !host.includes('.') || isIP(host) || /(?:^|\.)(local|localhost|internal|lan|home|arpa|onion)$/.test(host))
    throw Error('只允许访问公开网站域名和标准端口')
  return url
}

export function publicAddress(address, url) {
  const parsed=ip.process(address)
  if (parsed.range()==='unicast') return true
  // Some desktop network proxies assign synthetic DNS addresses. Only
  // accept these for TLS with hostname verification and never for IP URLs.
  return url.protocol==='https:' && parsed.kind()==='ipv4' && parsed.match(ip.parse('198.18.0.0'),15)
}

async function request(url,signal) {
  const records=await lookup(url.hostname,{all:true,verbatim:false})
  if (!records.length || records.some(r=>!publicAddress(r.address,url))) throw Error('拒绝访问非公开网络')
  const {address,family}=records[0]
  const get=url.protocol==='https:'?httpsGet:httpGet
  return new Promise((resolve,reject)=>{
    get(url,{agent:false,signal,family,lookup:(_name,_opts,cb)=>cb(null,address,family),
      headers:{'User-Agent':agent,'Accept-Language':'zh-CN,zh;q=0.9,en;q=0.7','Accept-Encoding':'identity',
        Accept:'text/html,application/xhtml+xml,text/plain,application/json,application/xml;q=0.9'}},resolve).on('error',reject)
  })
}

async function page(input,outer) {
  const timeout=AbortSignal.timeout(16000)
  const signal=outer?AbortSignal.any([outer,timeout]):timeout
  let url=publicUrl(input)
  try {
    for(let hops=0;hops<=4;hops++) {
      const res=await request(url,signal)
      const status=res.statusCode
      if(status>=300 && status<400 && res.headers.location) {
        res.destroy()
        url=publicUrl(new URL(res.headers.location,url))
        continue
      }
      if(status<200||status>=300) {res.destroy();throw Error('网页返回 HTTP '+status)}
      const type=res.headers['content-type']||''
      if(!/^(text\/|application\/(json|xml|rss\+xml|xhtml\+xml))/i.test(type)) {
        res.destroy()
        throw Error('只支持 HTML 或纯文本网页')
      }
      let size=0
      const chunks=[]
      for await(const chunk of res) {
        if((size+=chunk.length)>limit)throw Error('网页超过 3 MB')
        chunks.push(chunk)
      }
      const bytes=Buffer.concat(chunks)
      if(!/html/i.test(type))return {url:url.href,text:bytes.toString('utf8')}
      return {url:url.href,doc:loadBuffer(bytes,{encoding:{defaultEncoding:'utf-8',
        transportLayerEncodingLabel:type.match(/charset=([\w-]+)/i)?.[1]}})}
    }
    throw Error('网页跳转过多')
  } catch(e) {
    if(signal.aborted)throw Error('网页请求超时或已停止')
    if(e.code)throw Error('网页请求失败 '+e.code)
    throw e
  }
}

export async function readWeb({url,keyword},signal) {
  const result=await page(url,signal)
  const doc=result.doc
  let text=result.text, title=result.url
  if(doc) {
    title=clean(doc('title').first().text()) || title
    doc('script,style,noscript,svg,iframe,nav,footer,aside,form,button,template,[hidden]').remove()
    const main=doc('article,main,[role=main]').first()
    const body=main.length?main:doc('body')
    body.find('p,br,h1,h2,h3,h4,h5,h6,li,pre,div,tr,section').after('\n')
    text=body.text()
  }
  text=text.split('\n').map(clean).filter(Boolean).join('\n')
  if(!text)throw Error('页面没有可提取的正文，请尝试其他来源')
  const hit=keyword?text.toLowerCase().indexOf(keyword.toLowerCase()):-1
  const offset=Math.max(0,hit-1500)
  return [title,result.url,keyword&&hit<0?'未匹配到关键词，以下为开头内容':'',text.slice(offset,offset+15000)].filter(Boolean).join('\n')
}

export function extractResults(doc,base) {
  const results=[],seen=new Set()
  doc('li.b_algo, .result, .c-container, item').each((_,node)=>{
    if(results.length>=7)return false
    const box=doc(node),link=box.find('h2 a,h3 a,a.result__a').first()
    const title=clean(link.text()||box.find('title').text())
    try {
      let url=new URL(box.attr('mu')||link.attr('href')||box.find('link').first().text(),base)
      if(url.hostname.endsWith('.bing.com') && url.pathname==='/ck/a'){
        const encoded=url.searchParams.get('u')||''
        url=new URL(Buffer.from(encoded.replace(/^a1/,''),'base64url').toString())
      }
      if(url.searchParams.has('uddg') && url.hostname.endsWith('duckduckgo.com'))url=new URL(url.searchParams.get('uddg'))
      if(!title||seen.has(url.href)||url.hostname===new URL(base).hostname)return
      publicUrl(url)
      seen.add(url.href)
      const snippet=clean(box.find('p,.result__snippet,.c-abstract,description').first().text())
      results.push({title:title.slice(0,160),url:url.href,snippet:snippet.slice(0,400)})
    } catch { /* Ignore malformed or internal links. */ }
  })
  return results
}

export async function webSearch({query},signal) {
  if(!query.trim()||query.length>240)throw Error('请输入 1 到 240 字的公开检索词')
  const q=new URLSearchParams({q:query.trim()})
  const providers=['https://www.bing.com/search?'+q+'&format=rss','https://cn.bing.com/search?'+q,'https://www.bing.com/search?'+q,'https://html.duckduckgo.com/html/?'+q]
  const terms=Array.from(new Intl.Segmenter('zh',{granularity:'word'}).segment(query.toLowerCase()))
    .filter(t=>t.isWordLike && t.segment.length>=2).map(t=>t.segment)
  const focus=/\p{Script=Han}/u.test(query) && terms.filter(t=>/^[a-z][a-z\d.]{2,}$/i.test(t)).sort((a,b)=>b.length-a.length)[0]
  if(focus && !query.toLowerCase().startsWith(focus)){
    const adjusted=focus+' '+query.toLowerCase().replace(focus,'').trim()
    providers.splice(1,0,'https://www.bing.com/search?'+new URLSearchParams({q:adjusted}))
  }
  const matches=new Map()
  const errors=[]
  for(const source of providers) {
    signal?.throwIfAborted()
    try {
      const {doc,url,text}=await page(source,signal)
      const results=extractResults(doc || load(text,{xml:true}),url)
      for(const row of results){
        const content=(row.title+' '+row.url+' '+row.snippet).toLowerCase()
        if(focus && !content.includes(focus))continue
        const score=terms.length?terms.filter(t=>content.includes(t)).length:1
        if(score && !matches.has(row.url))matches.set(row.url,{row,score})
      }
      if([...matches.values()].some(m=>m.score>=Math.max(1,Math.ceil(terms.length*.6))))break
    } catch(e){errors.push(e.message)}
  }
  if(matches.size)return JSON.stringify([...matches.values()].sort((a,b)=>b.score-a.score).slice(0,7).map(m=>m.row))
  throw Error('未获得搜索结果，请换关键词或直接用 read_web 读取网址。'+(errors[0]||''))
}
