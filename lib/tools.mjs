import {isAbsolute} from 'node:path'
import {fileTarget} from './workspace.mjs'
import {readWeb,webSearch} from './web.mjs'
import {runCode} from './runner.mjs'

// Arithmetic only. No evaluation of model-supplied JavaScript.
export function calculate(source) {
  if (typeof source !== 'string' || source.length > 400) throw Error('算式过长或缺失')
  const tokens = source.match(/\d*\.?\d+(?:[eE][+-]?\d+)?|[^\s]/g) || []
  let cursor = 0
  const ops = {'+':[1,(a,b)=>a+b], '-':[1,(a,b)=>a-b], '*':[2,(a,b)=>a*b],
    '/':[2,(a,b)=>a/b], '%':[2,(a,b)=>a%b], '^':[3,(a,b)=>a**b]}
  function parse(min = 0) {
    const token = tokens[cursor++]
    let value
    if (token === '(') {
      value = parse()
      if (tokens[cursor++] !== ')') throw Error('括号不匹配')
    } else if (token === '-' || token === '+') value = (token === '-' ? -1 : 1) * parse(3)
    else value = Number(token)
    while (ops[tokens[cursor]]?.[0] >= min) {
      const op = tokens[cursor++], [priority, apply] = ops[op]
      value = apply(value, parse(priority + (op === '^' ? 0 : 1)))
    }
    return value
  }
  const result = parse()
  if (cursor !== tokens.length || !Number.isFinite(result)) throw Error('算式无效或结果溢出')
  return String(result)
}

export function tool(name, title, description, parameters, run, extra={}) {
  const properties = {}, required = []
  for (const [key, hint] of Object.entries(parameters)) {
    properties[key.replace(/\?$/,'')] = {type:'string',description:hint}
    if (!key.endsWith('?')) required.push(key)
  }
  return { name, title, description, run, ...extra,
    schema:{name, description, input_schema:{type:'object',properties,required,additionalProperties:false}} }
}

export function coreTools(workspace, memory) {
  const external={approval:({path})=>!!path&&isAbsolute(path)}
  const location='相对当前目录的路径，或本机绝对路径（需确认）'
  const file=fn=>(args,signal)=>{const target=fileTarget(workspace,args.path);return fn(target.ws,target.path,args,signal)}
  return [
    tool('web_search','联网搜索','搜索公开网页，返回来源标题、网址和摘要。不要发送隐私信息。',{query:'公开检索词'},webSearch),
    tool('read_web','读取网页','读取公开网页正文，可定位关键词。',{url:'完整网页地址','keyword?':'定位词'},readWeb),
    tool('run_code','运行代码','经确认在本机执行代码或命令，返回退出码和输出。已有脚本可用 PowerShell 运行。',
      {language:'node、python 或 powershell',code:'要执行的完整代码或命令','path?':'运行目录，默认当前工作区。'+location},
      file((ws,path,args,signal)=>runCode(args,ws.directory(path),signal)),{approval:true}),
    tool('list_files','浏览目录','列出本机文件与子目录',{'path?':location},
      file((ws,path)=>JSON.stringify(ws.list(path))),external),
    tool('read_file','读取文件','读取本机 UTF-8 文本，可指定起始行',{path:location,'line?':'起始行号，默认 1'},
      file((ws,path,{line})=>ws.read(path).split('\n').slice(Math.max(0,(Number(line)||1)-1)).join('\n')),external),
    tool('search_files','搜索文件','递归搜索本机文本，返回路径、行号和匹配内容',{query:'搜索的字面文本','path?':location},
      file((ws,path,{query})=>ws.search(query,path)),external),
    tool('write_file','写入文件','经用户逐次确认后，新建或覆盖本机文本文件',{path:location,content:'完整文件内容'},
      file((ws,path,{content})=>ws.write(path,content,true)), {approval:true}),
    ...(memory?[
      tool('recall_history','回忆对话','检索之前的对话，省略关键词时按时间查看近期问答。',{'query?':'关键词或短语'},
        ({query},signal,ctx)=>memory.recall(query,ctx.chat)),
      tool('save_memory','保存记忆','当用户明确要求记住信息时，经确认保存一条长期记忆。',{text:'需记住的信息，最多 500 字'},
        ({text})=>memory.add(text),{approval:true})
    ]:[]),
    tool('calculate','计算器','计算四则运算、括号、乘方 ^ 和取余 %',{expression:'数学算式'},
      ({expression})=>calculate(expression)),
    tool('current_time','日期与时间','查询本机当前日期、时间和指定时区时间',{'zone?':'IANA 时区，如 Asia/Shanghai'},
      ({zone})=>new Intl.DateTimeFormat('zh-CN',{dateStyle:'full',timeStyle:'long',timeZone:zone || undefined}).format(new Date()))
  ]
}

export async function runTool(tools, call, approve,signal,ctx={}) {
  const selected = tools.find(t=>t.name === call.name)
  try {
    if (!selected) throw Error('此工具未启用')
    const {properties,required} = selected.schema.input_schema
    const args = call.input
    if (!args || typeof args !== 'object' || Array.isArray(args)
      || required.some(k=>!Object.hasOwn(args,k)) || Object.keys(args).some(k=>!Object.hasOwn(properties,k) || typeof args[k] !== 'string'))
      throw Error('工具参数不正确')
    const confirm=typeof selected.approval==='function'?selected.approval(args):selected.approval
    if (confirm && !(await approve())) throw Error('用户拒绝或确认超时。请勿重试此操作。')
    signal?.throwIfAborted()
    const data = String(await selected.run(args,signal,ctx))
    return {result:data.length > 24000 ? data.slice(0,24000)+'\n[内容已截断]' : data}
  } catch (error) {
    return {result:error.code ? '本地文件操作失败，请检查路径、格式或权限' : error.message.slice(0,call.name==='run_code'?24000:300), failed:true}
  }
}
