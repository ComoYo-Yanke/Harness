import {useState,useEffect,useRef} from 'react'
import {createRoot} from 'react-dom/client'
import {PanelLeft,SquarePen,Search,Wrench,Puzzle,Settings,ChevronDown,FolderClosed,PanelRight,Brain,
  MessageSquare,Ellipsis,Trash2,Check,Settings2} from 'lucide-react'
import {api,request,Whale,IconBtn,Modal,modelName} from './common'
import {Registry,SearchPanel,Settings as Connection,Workspace,Runs,MemoryPanel} from './panels'
import {Composer,Conversation} from './chat'
import {beginTurn,applyEvent} from '../lib/turn.mjs'
import './style.css'

function Sidebar({state,collapsed,fold,panel,choose,start,id,loading}) {
  return <>
    {!collapsed && <button className="shade" aria-label="收起导航" onClick={fold}/>}
    <aside className={collapsed?'collapsed':''}>
      <div className="brand"><img src="/mark.svg" alt=""/>Harness<span className="grow"/>
        <IconBtn label="收起侧边栏" onClick={fold}><PanelLeft size={19}/></IconBtn>
      </div>
      <div className="sidebar-links">
        <button className="nav new" onClick={start}><SquarePen size={18}/>新建对话<kbd>Ctrl I</kbd></button>
        <button className="nav" onClick={()=>panel('search')}><Search/>搜索对话<kbd>Ctrl K</kbd></button>
        <button className="nav" onClick={()=>panel('tools')}><Wrench/>工具箱</button>
        <button className="nav" onClick={()=>panel('plugins')}><Puzzle/>插件中心</button>
        <button className="nav" onClick={()=>panel('memory')}><Brain/>记忆<kbd>{state.memoryEnabled?'已开启':'已关闭'}</kbd></button>
      </div>
      <div className="history">
        <h4>最近对话</h4>
        <div className="history-list">
          {!state.chats.length && <div className="empty-history">暂无对话记录</div>}
          {state.chats.map(chat=><div key={chat.id} className={'recent '+(chat.id===id?'selected':'')}>
            <button onClick={()=>choose(chat.id)}><MessageSquare size={15}/><span className="truncate">{chat.title}</span></button>
            <IconBtn label="对话选项" onClick={()=>panel(chat)}><Ellipsis size={17}/></IconBtn>
          </div>)}
        </div>
      </div>
      <div className="sidebottom">
        <button className="nav" onClick={()=>panel('settings')}><Settings/>设置</button>
        <div className="local"><i className={'dot '+(loading?'offline':'')}/>{loading?'连接本地服务中':'本地服务在线'}<small>v1.1.0</small></div>
      </div>
    </aside>
  </>
}

function Header({collapsed,fold,state,panel}) {
  const [open,toggle]=useState(false)
  const ref=useRef(null)
  useEffect(()=>{
    function dismiss(e){ if(!ref.current.contains(e.target)||e.key==='Escape')toggle(false) }
    document.addEventListener('pointerdown',dismiss)
    document.addEventListener('keydown',dismiss)
    return ()=>{document.removeEventListener('pointerdown',dismiss);document.removeEventListener('keydown',dismiss)}
  },[])
  return <header>
    {collapsed && <IconBtn label="展开侧边栏" onClick={fold}><PanelLeft size={19}/></IconBtn>}
    <div ref={ref} className="anchor">
      <button className="model" onClick={()=>toggle(!open)}><Whale/>{modelName(state.model)}<ChevronDown size={15}/></button>
      {open && <div className="popup model-popup">
        <small>当前模型</small>
        <div className="row"><Whale size={22}/><div className="grow">{modelName(state.model)}<small>{state.source}</small></div>{state.connected&&<Check size={16}/>}</div>
        <button onClick={()=>{toggle(false);panel('settings')}}><Settings2 size={16}/>切换模型与连接</button>
      </div>}
    </div>
    <div className="grow"/>
    <button className="work" onClick={()=>panel('workspace')} aria-label="工作区"><FolderClosed size={18}/><span>工作区</span></button>
    <i className="sep"/>
    <IconBtn label="运行记录" onClick={()=>panel('runs')}><PanelRight size={19}/></IconBtn>
  </header>
}

const initial={model:'',tools:[],plugins:[],chats:[]}
const mobile=()=>window.matchMedia('(max-width: 800px)').matches

function App() {
  const [state,update]=useState(initial)
  const [collapsed,collapse]=useState(mobile)
  const [overlay,show]=useState('')
  const [toast,toastText]=useState('')
  const [draft,setDraft]=useState('')
  const [files,setFiles]=useState([])
  const [focus,setFocus]=useState(0)
  const [chat,setChat]=useState({id:null,turns:[]})
  const [running,run]=useState(false)
  const [phase,setPhase]=useState('')
  const [approval,approve]=useState(null)
  const [mode,setMode]=useState(()=>localStorage.getItem('mode')==='chat'?'chat':'agent')
  const [thinking,setThinking]=useState(()=>localStorage.getItem('thinking')==='true')
  const [fail,setFail]=useState(false)
  const timer=useRef(null)
  const current=useRef(null)
  const chatRequest=useRef(0)
  function notify(message) {
    clearTimeout(timer.current)
    toastText(message)
    timer.current=setTimeout(()=>toastText(''),3000)
  }
  async function refresh() {
    try {update(await api('state'));setFail(false)}
    catch {setFail(true)}
  }
  useEffect(()=>{
    refresh()
    const check=setInterval(()=>{
      if(document.visibilityState==='visible')api('health').catch(()=>setFail(true))
    },20000)
    function showTab(){if(document.visibilityState==='visible')refresh()}
    document.addEventListener('visibilitychange',showTab)
    return ()=>{clearInterval(check);document.removeEventListener('visibilitychange',showTab)}
  },[])
  useEffect(()=>{localStorage.setItem('thinking',String(thinking))},[thinking])
  useEffect(()=>{localStorage.setItem('mode',mode==='chat'?'chat':'agent')},[mode])
  useEffect(()=>{
    if(!fail)return
    const retry=setInterval(refresh,4000)
    return ()=>clearInterval(retry)
  },[fail])
  useEffect(()=>{
    function key(e) {
      if(!(e.ctrlKey||e.metaKey)||overlay) return
      if(e.key.toLowerCase()==='k'){e.preventDefault();panel('search')}
      if(e.key.toLowerCase()==='i'){e.preventDefault();start()}
    }
    window.addEventListener('keydown',key)
    return ()=>window.removeEventListener('keydown',key)
  })
  function panel(what) {
    if(mobile())collapse(true)
    show(what)
  }
  function close(){show('')}
  function start(){
    if(current.current) return notify('请先停止当前生成')
    chatRequest.current++
    if(mobile())collapse(true)
    close()
    setFiles([]);setDraft('')
    setChat({id:null,turns:[]})
    setFocus(n=>n+1)
  }
  async function choose(id){
    if(current.current) return notify('请先停止当前生成')
    const ticket=++chatRequest.current
    try{
      const selected=await api('chat?id='+id)
      if(ticket!==chatRequest.current)return
      if(mobile())collapse(true)
      setFiles([]);setDraft('')
      setChat(selected)
      close()
    }catch(e){notify(e.message)}
  }
  function attach(selected) {
    const all=[...files,...selected]
    if(all.length>5 || all.reduce((total,f)=>total+f.text.length,0)>80000)
      return notify('最多添加 5 个文件，合计不超过 80000 字')
    setFiles(all);close()
    setFocus(n=>n+1)
  }
  async function send(repeat) {
    if(current.current)return
    if(!state.connected)return panel('settings')
    const prompt=repeat?.prompt ?? draft.trim()
    const attachments=repeat?.files || files
    if(!prompt && !attachments.length)return
    if(prompt.length>40000) return notify('请将消息缩短到 40000 字内')
    const controller=new AbortController()
    current.current=controller
    chatRequest.current++
    const body={id:chat.id,prompt,files:attachments,guide:mode==='guide',thinking,tools:mode!=='chat',client:2}
    const turn=beginTurn({...body,model:state.model})
    let id=chat.id, finished=false
    function render(){setChat({id,turns:[...chat.turns,{...turn}]})}
    render()
    setPhase('正在连接')
    run(true)
    if(!repeat){setDraft('');setFiles([])}
    try {
      const response=await request('run',body,controller.signal)
      if(!response.ok) throw Error((await response.json()).error)
      let buffer=''
      for await(const part of response.body.pipeThrough(new TextDecoderStream())){
        buffer+=part
        const lines=buffer.split('\n')
        buffer=lines.pop()
        for(const line of lines) {
          if(!line)continue
          const e=JSON.parse(line)
          if(e.type==='start')id=e.id
          if(e.type==='phase')setPhase(e.text)
          if(['text','tool','guide'].includes(e.type))setPhase('')
          if(e.type==='approval')approve(e)
          if(e.type==='result')approve(null)
          if(e.type==='finish')finished=true
          applyEvent(turn,e)
        }
        render()
      }
      if(!finished)throw Error('服务连接中断')
    } catch(e) {
      turn.error=controller.signal.aborted?'已停止生成':e.message
      render()
    } finally {
      current.current=null
      run(false);approve(null)
      refresh()
    }
  }
  async function stop() {
    if(!chat.id)return current.current?.abort()
    try{await api('stop',{id:chat.id})}catch{current.current?.abort()}
  }
  async function decide(allow) {
    try{await api('approve',{token:approval.token,allow});approve(current=>current?.token===approval.token?null:current)}
    catch(e){notify(e.message)}
  }
  async function changeChat(remove) {
    try{
      update(await api(remove?'delete':'rename',{id:overlay.id,title:overlay.title}))
      if(remove && chat.id===overlay.id)start()
      close()
    }catch(e){notify(e.message)}
  }
  const empty=chat.turns.length===0
  const props={state,update,close,notify}
  return <div className="app">
    <Sidebar {...{state,collapsed,panel,choose,start,id:chat.id,loading:!state.model||fail}} fold={()=>collapse(true)}/>
    <main>
      <Header {...{collapsed,state,panel}} fold={()=>collapse(false)}/>
      {fail && <button className="notice" onClick={refresh}>连接本地服务失败，点击重试</button>}
      {!fail && state.model && !state.connected && <button className="notice" onClick={()=>panel('settings')}>尚未连接 DeepSeek，点击配置 API Key</button>}
      <div className={empty?'home':'chat'}>
        {empty?<div className="welcome">
          <img className="whale" src="/whale.png" alt=""/>
          <h1>今天想做点什么？</h1>
        </div>:<Conversation key={chat.turns[0]?.time} {...{turns:chat.turns,running,phase,approval,decide,retry:send}}/>}
        <Composer {...{state,draft,setDraft,files,setFiles,attach,send:()=>send(),stop,running,panel,notify,thinking,setThinking,mode,setMode,focus,empty}}/>
      </div>
      <footer>内容由 AI 生成，请注意核实重要信息</footer>
    </main>
    {overlay==='search' && <SearchPanel choose={choose} close={close} chats={state.chats}/>}
    {overlay==='memory' && <MemoryPanel {...props}/>}
    {(overlay==='tools'||overlay==='plugins') && <Registry plugins={overlay==='plugins'} {...props}/>}
    {overlay==='workspace' && <Workspace {...props} attach={attach}/>}
    {overlay==='settings' && <Connection {...props}/>}
    {overlay==='runs' && <Runs turns={chat.turns} close={close} running={running}/>}
    {overlay?.id && <Modal title={overlay.confirm?'删除对话？':'对话选项'} close={close}>
      {overlay.confirm?<p>将永久删除「{overlay.title}」及其对话记录。</p>:
        <label className="field">对话标题<input value={overlay.title} maxLength="80" onChange={e=>show({...overlay,title:e.target.value})}/></label>}
      <div className="row"><button className="secondary danger" onClick={()=>overlay.confirm?changeChat(true):show({...overlay,confirm:true})}><Trash2 size={15}/>{overlay.confirm?'确认删除':'删除对话'}</button>
        <div className="grow"/><button className="secondary" onClick={close}>取消</button>
        {!overlay.confirm && <button className="primary" disabled={!overlay.title.trim()} onClick={()=>changeChat(false)}>保存</button>}
      </div>
    </Modal>}
    {toast && <div className="toast" role="status">{toast}</div>}
  </div>
}

createRoot(document.getElementById('root')).render(<App/>)
