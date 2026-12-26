import {useEffect,useRef,useState} from 'react'
import {Search,Trash2,Download,FilePlus2,FileText,FolderClosed,ArrowLeft,Upload,
  ChevronRight,Plus,MessageSquare,Activity} from 'lucide-react'
import {api,IconBtn,Modal,Toggle,ToolIcon,CopyButton,readText,modelName} from './common'

export function SearchPanel({choose,chats,close}) {
  const [query,setQuery]=useState('')
  const [failed,setFailed]=useState(false)
  const [results,setResults]=useState(chats)
  useEffect(()=>{
    setFailed(false)
    if (!query) {setResults(chats);return}
    let alive=true
    const timer=setTimeout(()=>api('chats?q='+encodeURIComponent(query)).then(rows=>{if(alive)setResults(rows)})
      .catch(()=>{if(alive)setFailed(true)}),150)
    return ()=>{alive=false;clearTimeout(timer)}
  },[query,chats])
  return <Modal title="搜索对话" close={close}>
    <div className="input-bar"><Search size={18}/><input autoFocus value={query} placeholder="输入标题或对话内容" onChange={e=>setQuery(e.target.value)}/></div>
    {failed && <p className="error">搜索失败，请检查本地服务</p>}
    <div className="results">{!results.length && <div className="blank">{query?'没有匹配的对话':'还没有对话记录'}</div>}
    {results.map(c=><button className="row result" key={c.id} onClick={()=>choose(c.id)}>
      <MessageSquare size={16}/><span className="truncate">{c.title}</span><small>{new Date(c.updated).toLocaleDateString()}</small>
    </button>)}</div>
  </Modal>
}

export function Registry({state,update,plugins,close,notify}) {
  const file = useRef(null)
  const [filter,setFilter]=useState(false)
  const [detail,setDetail]=useState(null)
  const [error,setError]=useState('')
  async function change(action,t,definition) {
    try {
      update(await api('tools',{action,name:t?.name,definition}))
      setError('')
      setDetail(null)
      if (['install','import'].includes(action)) notify('已安装并启用 '+(t?.title || definition.name))
    } catch (e) {setError(e.message)}
  }
  async function load(e) {
    const f = e.target.files[0]
    e.target.value=''
    if (!f) return
    try {
      if(f.size>40000) throw Error('插件文件过大')
      const manifest=JSON.parse(await f.text())
      if(!manifest || manifest.type!=='skill')throw Error()
      setDetail(manifest)
      setError('')
    } catch { setError('请选择有效的技能插件 JSON 文件（最大 40 KB）') }
  }
  const list = plugins?state.plugins.filter(t=>!filter || t.installed):state.tools
  return <Modal title={plugins?'插件中心':'工具箱'} close={close} wide>
    {plugins ? <>
      <div className="row tabs">
        <button className={!filter?'picked':''} onClick={()=>setFilter(false)}>全部插件</button>
        <button className={filter?'picked':''} onClick={()=>setFilter(true)}>已安装 {state.plugins.filter(t=>t.installed).length}</button>
        <button className="secondary push" onClick={()=>file.current.click()}><Upload size={15}/>导入插件</button>
        <input type="file" accept=".json" hidden ref={file} onChange={load}/>
      </div>
      {detail && <div className="panel-block">
        <strong>确认安装「{String(detail?.name || '')}」</strong>
        <pre>{String(detail?.instructions || '缺少插件说明')}</pre>
        <p className="muted">技能会向模型提供指令，请检查内容并只安装可信插件。</p>
        <div className="row"><button className="secondary" onClick={()=>setDetail(null)}>取消</button>
          <button className="primary" onClick={()=>change('import',null,detail)}>确认安装</button></div>
      </div>}
    </>:<p className="muted">智能体可以按需联网。执行代码、访问绝对路径、写入文件或保存记忆前，都会显示详情并请求确认。</p>}
    {error && <p className="error">{error}</p>}
    <div className={plugins?'plugin-grid':'tool-list'}>
      {list.map((t,i)=><div className={plugins?'plugin-card':'row tool-row'} key={t.name}>
        <div className={'tile color'+(i%4)}><ToolIcon name={t.name}/></div>
        <div className="grow"><strong>{t.title}</strong><p>{t.description}</p></div>
        <div className="row controls">
          {plugins && !t.installed ? <button className="secondary" onClick={()=>change('install',t)}><Plus size={15}/>安装</button>:
          <>
            {plugins && <><small>{t.enabled?'已启用':'已停用'}</small><span className="grow"/>
              <IconBtn label={'卸载'+t.title} onClick={()=>change('remove',t)}><Trash2 size={15}/></IconBtn></>}
            <Toggle label={t.title} on={t.enabled} change={on=>change(on?'enable':'disable',t)}/>
          </>}
        </div>
      </div>)}
    </div>
    {!list.length && <div className="blank">还没有安装插件</div>}
    {plugins && <div className="tips">支持导入 JSON 技能插件。<a href="/review.json" download="code-review.json">下载示例 <Download size={13}/></a></div>}
  </Modal>
}

export function Settings({state,update,close,notify}) {
  const [key,setKey]=useState('')
  const [model,setModel]=useState('deepseek-flash')
  const [error,setError]=useState('')
  async function connect(reset=false) {
    try {
      update(await api('connection',reset?{reset:true}:{model,key:key.trim()}))
      notify(reset?'已恢复本机配置':'已切换到官方 API 配置')
      close()
    } catch (e) {setError(e.message)}
  }
  return <Modal title="连接设置" close={close}>
    <div className="panel-block info">
      <div><span>当前模型</span><strong>{modelName(state.model)}</strong></div>
      <div><span>模型标识</span><code>{state.model}</code></div>
      <div><span>连接来源</span><span>{state.source}</span></div>
      <div><span>Claude Code</span><span>{state.claude?'已检测到，可在智能体菜单启用引导':'本机未检测到'}</span></div>
    </div>
    {state.temporary && <button className="secondary" onClick={()=>connect(true)}>恢复本机配置</button>}
    <h3>使用 DeepSeek 官方 API</h3>
    <label className="field">模型<select value={model} onChange={e=>setModel(e.target.value)}>
      <option value="deepseek-flash">DeepSeek V4.1 Flash</option><option value="deepseek-v4-pro">DeepSeek V4 Pro</option>
    </select></label>
    <label className="field">API Key<input type="password" value={key} autoComplete="off" placeholder="sk-…" onChange={e=>setKey(e.target.value)}/></label>
    <p className="muted">手动输入的密钥仅保存在本次服务进程的内存中。重启后会重新读取环境变量或本机 Claude Code 配置。</p>
    {error && <p className="error">{error}</p>}
    <div className="row end"><button className="secondary" onClick={close}>关闭</button>
      <button disabled={!key.trim()} className="primary" onClick={()=>connect()}>应用配置</button></div>
  </Modal>
}

export function MemoryPanel({state,update,close}) {
  const [text,setText]=useState('')
  const [error,setError]=useState('')
  async function change(data){
    try{
      update(await api('memory',data))
      if(data.action==='add')setText('')
      setError('')
    }catch(e){setError(e.message)}
  }
  return <Modal title="记忆" close={close}>
    <div className="row"><strong className="grow">跨对话记忆</strong>
      <Toggle label="跨对话记忆" on={state.memoryEnabled} change={enabled=>change({action:'toggle',enabled})}/></div>
    <p>开启后，新对话会将上次对话的最近三轮文字问答发给模型。智能体也可以按需检索更早的对话。关闭后从下一次发送起停用这些功能，保留已保存内容。</p>
    <h3>长期记忆 · {state.memories.length} / 30</h3>
    <p>每轮都会带上这些信息。你可以直接添加，也可以告诉智能体「记住……」，确认后保存。请勿填写密钥。</p>
    {state.memoryEnabled && <div className="row note-entry">
      <input className="input-bar grow" maxLength={500} value={text} placeholder="例如，我习惯使用 TypeScript" onChange={e=>setText(e.target.value)}/>
      <button className="primary" disabled={!text.trim()} onClick={()=>change({action:'add',text})}>添加</button>
    </div>}
    {error && <p className="error">{error}</p>}
    {state.memories.map(note=><div className="row note-row" key={note.id}>
      <span className="grow">{note.text}</span>
      <IconBtn label="删除记忆" onClick={()=>change({action:'remove',id:note.id})}><Trash2 size={15}/></IconBtn>
    </div>)}
  </Modal>
}

export function Workspace({state,attach,close,update}) {
  const [editing,edit]=useState(false)
  const [path,setPath]=useState('')
  async function switchRoot(reset=false) {
    try {
      const next=await api('workspace',{path:path.trim().replace(/^"|"$/g,''),reset})
      update(next);edit(false);setPath('');setDir('');setPreview(null);setList([]);setError('')
      refresh(n=>n+1)
    } catch(e){setError(e.message)}
  }
  const file=useRef(null)
  const [dir,setDir]=useState('')
  const [list,setList]=useState([])
  const [preview,setPreview]=useState(null)
  const [error,setError]=useState('')
  const [version,refresh]=useState(0)
  useEffect(()=>{
    let alive=true
    api('files?path='+encodeURIComponent(dir)).then(rows=>{if(alive)setList(rows)}).catch(e=>setError(e.message))
    return ()=>{alive=false}
  },[dir,version])
  async function open(item) {
    setError('')
    const path = dir ? dir+'/'+item.name : item.name
    if (item.directory) return setDir(path)
    try {setPreview({name:path,...await api('file?path='+encodeURIComponent(path))})}
    catch(e){setError(e.message)}
  }
  async function upload(e) {
    const f=e.target.files[0]
    e.target.value=''
    if (!f) return
    try {
      const {name,text}=await readText(f)
      await api('upload',{name:dir?dir+'/'+name:name,text})
      setError('')
      refresh(n=>n+1)
    } catch(e){setError(e.message)}
  }
  function download() {
    const link=document.createElement('a')
    link.href=URL.createObjectURL(new Blob([preview.text],{type:'text/plain;charset=utf-8'}))
    link.download=preview.name.split('/').at(-1)
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),3000)
  }
  return <Modal title="工作区" close={close} wide>
    <div className="row folder-path"><code className="grow">{state.workspace}</code><CopyButton text={state.workspace}/>
      <button className="secondary" onClick={()=>edit(!editing)}>{editing?'取消':'切换目录'}</button></div>
    {editing && <div className="panel-block">
      <input className="input-bar" aria-label="目录绝对路径" placeholder="粘贴本机已有目录的绝对路径" value={path} onChange={e=>setPath(e.target.value)}/>
      <p>切换后所有对话默认在这个目录运行代码。智能体可以直接浏览和读取其中的普通文本，写入仍需确认。只想访问一次时，可在消息里直接提供绝对路径。</p>
      <div className="row end">{state.workspace!==state.defaultRoot&&<button className="secondary" onClick={()=>switchRoot(true)}>恢复默认目录</button>}
        <button className="primary" disabled={!path.trim()} onClick={()=>switchRoot()}>使用此目录</button></div>
    </div>}
    <div className="row file-head">
      {(dir||preview) && <IconBtn label="返回" onClick={()=>{setError('');preview?setPreview(null):setDir(dir.split('/').slice(0,-1).join('/'))}}><ArrowLeft size={17}/></IconBtn>}
      <strong className="truncate">{preview?.name || dir || '全部文件'}</strong>
      <div className="grow"/>
      {preview?<><IconBtn label="下载文件" onClick={download}><Download size={17}/></IconBtn>
      <button className="primary" onClick={()=>attach([preview])}>添加到对话</button></>:
      <button className="secondary" onClick={()=>file.current.click()}><FilePlus2 size={15}/>上传文本</button>}
      <input type="file" hidden ref={file} onChange={upload}/>
    </div>
    {error && <p className="error">{error}</p>}
    {preview?<pre className="preview">{preview.text||'（空文件）'}</pre>:<>
      {list.map(item=><button key={item.name} onClick={()=>open(item)} className="row result">
        {item.directory?<FolderClosed size={17}/>:<FileText size={17}/>}<span className="truncate">{item.name}</span><ChevronRight size={15}/></button>)}
      {!list.length && <div className="blank"><FolderClosed size={30}/>此目录为空</div>}
      <p className="tips">开启文件工具后，智能体可以读取这里的文本。请勿放入密钥或敏感资料。</p>
    </>}
  </Modal>
}

export function Runs({turns,close,running}) {
  return <Modal title="运行记录" close={close}>
    {!turns.length && <div className="blank"><Activity size={32}/>本次对话还没有运行记录</div>}
    {[...turns].reverse().map((t,i)=><div className="panel-block run" key={t.time}>
      <div className="row"><strong className="truncate">{t.prompt||'附件分析'}</strong><small>{new Date(t.time).toLocaleTimeString()}</small></div>
      <p>{modelName(t.model)} · {t.thinking?'深度思考':'标准模式'} · {t.tokens.toLocaleString()} tokens</p>
      {t.items.filter(x=>x.type!=='text').map((x,j)=><details key={j}>
        <summary>{x.type==='guide'?'Claude Code 引导':x.title} · {x.failed?'失败':x.result===undefined&&x.type==='tool'?(running&&!i?'运行中':'已中止'):'完成'}</summary>
        <pre>{x.text || JSON.stringify(x.input,null,2)+'\n'+(x.result||'')}</pre>
      </details>)}
      <small>{t.error || (!i && running?'生成中':'已完成')}</small>
    </div>)}
  </Modal>
}
