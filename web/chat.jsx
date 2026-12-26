import {useRef,useState,useEffect} from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {ArrowUp,Brain,ChevronDown,Check,Bot,Square,Network,FileText,FileSearch,Paperclip,CodeXml,
  PenLine,ListChecks,Plus,MessageSquare,RefreshCw,Languages,ChartColumn,
  Wrench,FolderClosed,X,RotateCcw,ChevronRight,Globe,Terminal} from 'lucide-react'
import {IconBtn,CopyButton,ToolIcon,Whale,modelName,readText} from './common'

const suggestions = [
  ['编写代码',CodeXml,'帮我写一段代码，实现以下功能：'],
  ['分析文件',FileSearch,'请分析附件的主要内容，提取关键信息并总结：'],
  ['联网搜索',Globe,'请联网检索并核对资料，附上来源链接：'],
  ['帮我写作',PenLine,'请帮我写一篇关于以下主题的文章：'],
  ['制定计划',ListChecks,'请为我制定一份可执行的计划，目标是：'],
  ['翻译润色',Languages,'请翻译并润色下面这段内容：'],
  ['数据分析',ChartColumn,'帮我分析这组数据的变化趋势与异常值：'],
  ['运行代码',Terminal,'请在本机运行以下代码，并根据输出解释结果：']
]

const modes=[
  ['agent','智能体',Bot,'DeepSeek 自主选择工具'],
  ['guide','Claude 引导',Network,'Claude Code 先规划，DeepSeek 执行'],
  ['chat','对话',MessageSquare,'只聊天，关闭工具和插件']
]

export function Composer({state,draft,setDraft,files,setFiles,attach,send,stop,running,panel,notify,
  thinking,setThinking,mode,setMode,focus,empty}) {
  const [popup,menu]=useState('')
  const [group,setGroup]=useState(0)
  const input=useRef(null)
  const box=useRef(null)
  const file=useRef(null)
  const [drag,setDrag]=useState(false)
  const modeInfo = modes.find(m=>m[0]===mode)
  const ModeIcon=modeInfo[2]
  const active=[...state.tools,...state.plugins].filter(t=>t.enabled)
  useEffect(()=>{
    if (focus) input.current?.focus()
  },[focus])
  useEffect(()=>{
    const el=input.current
    el.style.height='auto'
    el.style.height=Math.min(el.scrollHeight,200)+'px'
  },[draft,empty])
  useEffect(()=>{
    function outside(e) {
      if (e.key==='Escape' || (e.type==='pointerdown' && (!box.current?.contains(e.target) || e.target===input.current))) menu('')
    }
    document.addEventListener('pointerdown',outside)
    document.addEventListener('keydown',outside)
    return ()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',outside)}
  },[])
  function toggle(name){menu(popup===name?'':name)}
  function suggest(item){
    if(item[1]===Globe||item[1]===Terminal)setMode(mode==='chat'?'agent':mode)
    setDraft(item[2])
    input.current.focus()
    menu('')
  }
  async function load(list) {
    try {
      const selected=Array.from(list)
      if(selected.length>5) throw Error('最多可添加 5 个附件')
      if(selected.length) attach(await Promise.all(selected.map(readText)))
    } catch (e) { notify(e.message) }
  }
  const slash=draft==='/' || draft==='／'
  return <div className={'compose-region '+(empty?'':'conversation-mode')}>
    <div className={'composer '+(drag?'drag':'')} ref={box}
      onDragOver={e=>{e.preventDefault();setDrag(true)}} onDragLeave={e=>{if(!box.current.contains(e.relatedTarget))setDrag(false)}}
      onDrop={e=>{e.preventDefault();setDrag(false);load(e.dataTransfer.files)}}>
      {files.length>0 && <div className="attachments">{files.map((f,i)=><span className="file-tag" key={i}>
        <FileText size={16}/><span className="truncate">{f.name}</span>
        <IconBtn label="移除附件" onClick={()=>setFiles(old=>old.filter((_,idx)=>idx!==i))}><X size={13}/></IconBtn>
      </span>)}</div>}
      {slash && <div className="popup slash">
        {suggestions.map(item=>{const Icon=item[1];return <button key={item[0]} onClick={()=>suggest(item)}><Icon size={17}/>{item[0]}</button>})}</div>}
      <textarea ref={input} rows={1} value={draft} aria-label="发送消息"
        placeholder={drag?'松开以添加文本附件':'给 DeepSeek 发送消息，输入 / 查看快捷指令'}
        onChange={e=>{setDraft(e.target.value);menu('')}}
        onKeyDown={e=>{
          if(e.nativeEvent.isComposing || e.keyCode===229) return
          if(e.key==='Escape' && slash) setDraft('')
          if(e.key==='Enter'&&!e.shiftKey) {e.preventDefault();if(!running&&!slash)send()}
        }}
        onPaste={e=>{if(e.clipboardData.files.length){e.preventDefault();load(e.clipboardData.files)}}}
      />
      <div className="toolbar">
        <div className="anchor">
          <IconBtn label="添加附件" className="add" onClick={()=>toggle('add')}><Plus size={21}/></IconBtn>
          <input type="file" hidden ref={file} multiple onChange={e=>{load(e.target.files);e.target.value=''}}/>
          {popup==='add' && <div className="popup attachment-menu">
            <button onClick={()=>{menu('');file.current.click()}}><Paperclip size={16}/>上传文本或代码</button>
            <button onClick={()=>{menu('');panel('workspace')}}><FolderClosed size={16}/>从工作区选择</button>
          </div>}
        </div>
        <i className="sep"/>
        <div className="anchor">
          <button className="option" aria-label="选择运行模式" onClick={()=>toggle('mode')}><ModeIcon size={17}/>{modeInfo[1]}<ChevronDown size={13}/></button>
          {popup==='mode' && <div className="popup mode-popup">
            {modes.map(([id,name,Icon,hint])=><button key={id} disabled={id==='guide'&&!state.claude}
              onClick={()=>{setMode(id);menu('')}}><Icon size={18}/>
              <span className="grow">{name}<small>{id==='guide'&&!state.claude?'未找到本机 Claude Code':hint}</small></span>
              {id===mode&&<Check size={16}/>}</button>)}
          </div>}
        </div>
        <button className={'option '+(thinking?'active':'')} aria-pressed={thinking} onClick={()=>{setThinking(!thinking);menu('')}}><Brain size={17}/>深度思考</button>
        {mode!=='chat' && <div className="anchor">
          <button className="option" aria-label="可用工具" onClick={()=>toggle('tools')}><Wrench size={16}/>工具<ChevronDown size={13}/></button>
          {popup==='tools' && <div className="popup tools-popup">
            <small>当前可用 · {active.length}</small>
            {active.map(t=><div key={t.name} className="row"><ToolIcon name={t.name} size={15}/>{t.title}</div>)}
            <button onClick={()=>{menu('');panel('tools')}}>管理工具<ChevronRight size={15}/></button>
            <button onClick={()=>{menu('');panel('plugins')}}>插件中心<ChevronRight size={15}/></button>
          </div>}
        </div>}
        <div className="grow"/>
        {running?<IconBtn label="停止生成" className="send" onClick={stop}><Square size={14} fill="currentColor"/></IconBtn>:
        <IconBtn label="发送" className="send" disabled={(!draft.trim()&&!files.length)||slash} onClick={send}><ArrowUp size={23} strokeWidth={2.3}/></IconBtn>}
      </div>
    </div>
    {empty && <div className="suggestions">
      {suggestions.slice(group,group+4).map((item,i)=>{const Icon=item[1];return <button className={'suggestion color'+i} key={item[0]} onClick={()=>suggest(item)}>
        <Icon size={17}/>{item[0]}</button>})}
      <IconBtn label="换一组" className="refresh" onClick={()=>setGroup(group?0:4)}><RefreshCw size={15}/></IconBtn>
    </div>}
  </div>
}

const components={
  a:({children,href})=>/^https?:\/\//i.test(href)?<a href={href} target="_blank" rel="noopener noreferrer">{children}</a>:<span>{children}</span>,
  img:({alt})=><span>{alt}</span>,
  pre:({children})=><div className="codeblock"><div className="row"><span>{children?.props?.className?.replace('language-','')||'代码'}</span>
    <CopyButton text={String(children?.props?.children ||'')}/></div><pre>{children}</pre></div>,
  table:({children})=><div className="table-wrap"><table>{children}</table></div>
}

function Approval({item,approval,decide}){
  const args=item.input
  const run=item.name==='run_code',write=item.name==='write_file',save=item.name==='save_memory'
  const title=run?'在本机执行 '+args.language+'？':write?'允许写入文件吗？':save?'保存到长期记忆？':'允许访问本机路径吗？'
  return <div className="approve">
    <strong>{title}</strong>
    {!save && <p>当前工作区　{approval.root}</p>}
    {args.path && <p>目标路径　{args.path}</p>}
    <pre>{run?args.code:write?args.content:save?args.text:JSON.stringify(args,null,2)}</pre>
    <p>{run?'代码会以当前用户权限运行，可访问工作区外的文件、修改系统或联网。输出将返回模型。请先检查完整代码。':
      write?'如果文件已存在，将覆盖原内容。':save?'开启记忆时，之后的对话会带上这条信息。':'本次访问的结果将发送给模型并保存到对话记录。'}</p>
    <div className="row end"><button className="secondary" onClick={()=>decide(false)}>拒绝</button>
      <button className="primary" onClick={()=>decide(true)}>{run?'允许运行':write?'允许写入':save?'保存记忆':'允许本次访问'}</button></div>
  </div>
}

function SearchResults({result}){
  let rows
  try{rows=JSON.parse(result)}catch{return <pre>{result}</pre>}
  return <div className="sources">{rows.map(row=><a key={row.url} href={row.url} target="_blank" rel="noopener noreferrer">
    {row.title}<small>{new URL(row.url).hostname}</small></a>)}</div>
}

export function Conversation({turns,running,phase,approval,decide,retry}) {
  const container=useRef(null)
  const follow=useRef(true)
  useEffect(()=>{
    if(follow.current || approval) container.current.scrollTop=container.current.scrollHeight
  },[turns,running,phase,approval])
  return <div className="conversation" ref={container} onScroll={e=>{
    const el=e.currentTarget
    follow.current=el.scrollHeight-el.scrollTop-el.clientHeight<100
  }}><div className="thread">
    {turns.map((turn,i)=>{
      const generating=running && i===turns.length-1
      const answer=turn.items.filter(s=>s.type==='text').map(s=>s.text).join('\n')
      return <section key={i} className="turn">
        <div className="user">
          {turn.files.map((f,j)=><span className="file-tag" key={j}><FileText size={16}/>{f.name}</span>)}
          {turn.prompt && <div className="bubble">{turn.prompt}</div>}
        </div>
        <div className="assistant">
          <div className="assistant-name"><Whale size={23}/>{modelName(turn.model)}</div>
          {turn.memory && <div className="memory-hint">已参考{[turn.memory.recent>0&&('上次对话的 '+turn.memory.recent+' 轮问答'),turn.memory.count>0&&(turn.memory.count+' 条长期记忆')].filter(Boolean).join('和')}</div>}
          {turn.items.map((item,j)=>{
            if(item.type==='text')return <div className="markdown" key={j}><Markdown remarkPlugins={[remarkGfm]} components={components}>{item.text}</Markdown></div>
            const waiting=generating && j===turn.items.length-1 && approval?.id===item.id && item.type==='tool'
            return <div key={j} className="step">
              {item.type==='guide'?<details><summary><Network size={15}/>Claude Code 引导 · {item.failed?'已跳过':'规划完成'}<ChevronDown size={14}/></summary>
                <p>{item.text}</p></details>:waiting?<Approval {...{item,approval,decide}}/>:<details><summary><ToolIcon name={item.name} size={15}/>{item.title} · {item.failed?'未完成':item.result!==undefined?'完成':generating?'调用中':'已中止'}<ChevronDown size={14}/></summary>
                <pre>{item.name==='run_code'?item.input?.code:JSON.stringify(item.input,null,2)}</pre>
                {item.name==='web_search' && item.result && !item.failed?<SearchResults result={item.result}/>:<pre>{item.result}</pre>}</details>}
            </div>
          })}
          {generating && !approval && phase && <div className="phase"><i/>{phase}</div>}
          {turn.error && <div className="error">{turn.error}</div>}
          {!generating && <div className="row actions">
            {answer && <CopyButton text={answer}/>}
            {i===turns.length-1 && <IconBtn label="重新发送" onClick={()=>retry(turn)}><RotateCcw size={15}/></IconBtn>}
            {!!turn.tokens && <small>{turn.tokens.toLocaleString()} tokens</small>}
          </div>}
        </div>
      </section>
    })}
  </div></div>
}
