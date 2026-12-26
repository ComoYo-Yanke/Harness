import {useEffect,useRef,useState} from 'react'
import {X,Check,Copy,FolderOpen,FileText,Search,FilePenLine,Calculator,Clock,FileSpreadsheet,
  Braces,WholeWord,BookOpen,Scale,Globe,BookOpenText,Terminal,History,Brain} from 'lucide-react'

export function request(path, data, signal) {
  return fetch('/api/'+path,{headers:{'x-harness':'local','Content-Type':'application/json'},
    method:data===undefined?'GET':'POST',body:JSON.stringify(data),signal})
}

export async function api(path,data) {
  const response = await request(path,data)
  const body = await response.json()
  if (!response.ok) throw Error(body.error || '本地服务请求失败')
  return body
}

export function modelName(id='') {
  if (id === 'deepseek-flash' || /^deepseek-v4\.1-flash/i.test(id)) return 'DeepSeek V4.1 Flash'
  if (id === 'deepseek-v4-pro') return 'DeepSeek V4 Pro'
  return id || 'DeepSeek'
}

export function Whale({size=26}) {
  return <svg width={size} height={size} viewBox="0 0 36 30" fill="currentColor" aria-hidden="true">
    <path d="M32 5c-2 .2-4 1.6-5 3.1C25 6.3 22 5 20 5c.2 3.3 2.3 6.1 5.1 6.8-1.3 4-5.2 1.8-8.1-.8C11.3 6.1 3 8.4 1.4 15c-1.7 6.6 4.2 12 13 12 8.6 0 15-6.6 15-15C32.5 11 34 8.4 34.6 5z"/>
    <path fill="white" d="M3 17.6c1.3-3.8 5.9-4.7 9.6-1 2 2 4 3.6 7.5 4.8C14.2 26 4 24.1 3 17.6Z"/>
    <circle cx="7.6" cy="17.6" r="1.2"/>
    <path d="M15 9c-.2-3-1-5-3-7 4 .3 6.3 3 6 7Z"/>
  </svg>
}

export function IconBtn({label,children,className='',...props}) {
  return <button type="button" aria-label={label} title={label} className={'icon-btn '+className} {...props}>{children}</button>
}

export function CopyButton({text}) {
  const [ok,setOk] = useState(false)
  return <IconBtn label={ok?'已复制':'复制'} onClick={async()=>{
    await navigator.clipboard.writeText(text)
    setOk(true)
    setTimeout(()=>setOk(false),1500)
  }}>{ok?<Check size={15}/>:<Copy size={15}/>}</IconBtn>
}

export function Toggle({label,on,change,disabled}) {
  return <button className={'toggle '+(on?'on':'')} role="switch" aria-label={label}
    aria-checked={on} disabled={disabled} onClick={()=>change(!on)}><i/></button>
}

export function Modal({title,close,children,wide=false}) {
  const ref = useRef(null)
  useEffect(()=>{
    const dialog = ref.current
    dialog.showModal()
    dialog.querySelector('.input-bar input')?.focus()
    return ()=>dialog.close()
  },[])
  return <dialog ref={ref} aria-label={title} className={wide?'wide':''}
    onCancel={e=>{e.preventDefault();close()}} onClick={e=>{if(e.target===ref.current)close()}}>
    <div className="dialog-body">
      <div className="dialog-head"><h2>{title}</h2><IconBtn label="关闭" onClick={close}><X size={19}/></IconBtn></div>
      <div className="dialog-main">{children}</div>
    </div>
  </dialog>
}

const icons = {web_search:Globe,read_web:BookOpenText,run_code:Terminal,recall_history:History,save_memory:Brain,
  list_files:FolderOpen,read_file:FileText,search_files:Search,write_file:FilePenLine,
  calculate:Calculator,current_time:Clock,csv_summary:FileSpreadsheet,text_stats:WholeWord,json_format:Braces,unit_convert:Scale}
export function ToolIcon({name,size=20}) {
  const Icon = icons[name] || BookOpen
  return <Icon size={size}/>
}

export async function readText(file) {
  if (file.size>512*1024) throw Error('请选择 512 KB 以内的文本文件')
  let text
  try {text = new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())}
  catch {throw Error('仅支持 UTF-8 编码的文本、代码或表格')}
  if (text.includes('\0')) throw Error('不支持二进制附件')
  return {name:file.name,text}
}
