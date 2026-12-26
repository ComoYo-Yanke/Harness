import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {delimiter,join,isAbsolute} from 'node:path'

const win=process.platform==='win32'
const systemRoot=process.env.SystemRoot||'C:\\Windows'
const system32=join(systemRoot,'System32')
function executable(names) {
  for(const name of names) for(const dir of (process.env.PATH||'').split(delimiter)){
    if(!isAbsolute(dir))continue
    const file=join(dir,win?name+'.exe':name)
    if(existsSync(file))return file
  }
}

const python=executable(win?['python']:['python3','python'])
const shell=executable(['pwsh']) || (win && join(system32,'WindowsPowerShell','v1.0','powershell.exe'))

export function runCode({language,code},cwd,signal,timeout=60000) {
  if (!code?.trim()||code.length>32000||code.includes('\0'))throw Error('代码应为 1 至 32000 字符')
  signal?.throwIfAborted()
  let file,args,stdin=code
  switch(language.toLowerCase()){
    case 'node': case 'nodejs': case 'javascript': case 'js':
      file=process.execPath; args=['-']; break
    case 'python3': case 'python': case 'py':
      file=python; args=['-X','utf8','-']; break
    case 'pwsh': case 'powershell':
      file=shell
      args=['-NoLogo','-NoProfile','-NonInteractive','-Command',
        "[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); $ErrorActionPreference='Stop';\n"+code]
      stdin=''
      break
    default: throw Error('支持 node、python 或 powershell')
  }
  if(!file)throw Error('本机没有找到该解释器')
  // Avoid passing the server's API credentials to child processes.
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>
    /^(path|pathext|systemroot|comspec|temp|tmp|userprofile|appdata|localappdata|programfiles|windir|home|lang|lc_all)$/i.test(k)))
  return new Promise((resolve,reject)=>{
    const child=spawn(file,args,{cwd,env,windowsHide:true,detached:!win,stdio:'pipe'})
    let out='',err='',reason='',done=false
    function stop(message) {
      if(done||reason)return
      reason=message
      if(!child.pid)return
      if(win) {
        const killer=spawn(join(system32,'taskkill.exe'),['/pid',String(child.pid),'/t','/f'],{windowsHide:true,stdio:'ignore'})
        killer.on('error',()=>child.kill())
      } else {
        try { process.kill(-child.pid,'SIGKILL') } catch {child.kill()}
      }
    }
    const abort=()=>stop('用户已停止运行')
    const timer=setTimeout(()=>stop('脚本执行超时'),timeout)
    signal?.addEventListener('abort',abort,{once:true})
    function finish(){
      done=true
      clearTimeout(timer)
      signal?.removeEventListener('abort',abort)
    }
    child.stdout.setEncoding('utf8').on('data',chunk=>{
      out+=chunk
      if(out.length+err.length>1000000)stop('输出量超限')
    })
    child.stderr.setEncoding('utf8').on('data',chunk=>{
      err+=chunk
      if(out.length+err.length>1000000)stop('输出量超限')
    })
    child.once('error',()=>{finish();reject(Error('无法启动解释器，请检查安装和目录'))})
    child.once('close',exit=>{
      finish()
      const report=['退出码 '+(exit??'中断'),reason,'标准输出\n'+out.slice(0,15000),
        err&&'标准错误\n'+err.slice(0,8000), (out.length>15000||err.length>8000)&&'[输出已截断]'].filter(Boolean).join('\n')
      if(reason || exit!==0)reject(Error(report))
      else resolve(report)
    })
    child.stdin.on('error',()=>{})
    child.stdin.end(stdin)
  })
}
