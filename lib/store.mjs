import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { skillPlugin } from '../plugins/catalog.mjs'

export function openStore(file, builtin, catalog) {
  const db = new DatabaseSync(file)
  db.exec(`PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS plugins(name TEXT PRIMARY KEY, enabled INTEGER, definition TEXT);
    CREATE TABLE IF NOT EXISTS disabled(name TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS preferences(key TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS memories(id TEXT PRIMARY KEY,text TEXT NOT NULL UNIQUE);
    CREATE TABLE IF NOT EXISTS chats(id TEXT PRIMARY KEY, title TEXT, updated INTEGER);
    CREATE TABLE IF NOT EXISTS turns(id TEXT PRIMARY KEY, chat TEXT REFERENCES chats(id) ON DELETE CASCADE, data TEXT);
    CREATE INDEX IF NOT EXISTS by_chat ON turns(chat);`)
  const preference=key=>db.prepare('SELECT value FROM preferences WHERE key=?').get(key)?.value
  const setPreference=(key,value)=>db.prepare('INSERT OR REPLACE INTO preferences VALUES (?,?)').run(key,String(value))
  const enabled=()=>preference('memory')!=='off'
  const notes=()=>db.prepare('SELECT * FROM memories ORDER BY rowid DESC').all()
  function add(text){
    if(!enabled()) throw Error('记忆已关闭')
    if(typeof text!=='string'||!text.trim()||text.length>500)throw Error('记忆限 1 至 500 字')
    if(notes().length>=30)throw Error('已达到 30 条记忆上限，请先清理')
    db.prepare('INSERT OR IGNORE INTO memories VALUES (?,?)').run(randomUUID(),text.trim())
    return '已保存长期记忆'
  }
  function excerpts(query,except,latestOnly) {
    if(!enabled())return []
    // Preserve the predecessor at chat creation, even when switching tabs.
    const before=latestOnly?db.prepare('SELECT min(rowid) AS boundary FROM turns WHERE chat=?').get(except).boundary:null
    const last=latestOnly?db.prepare('SELECT chat FROM turns WHERE (? IS NULL OR rowid<?) AND chat<>? ORDER BY rowid DESC LIMIT 1').get(before,before,except)?.chat:null
    if(latestOnly&&!last)return []
    const out=[]
    const needle=query?.trim().toLowerCase()||''
    const clip=(text,n)=>{
      const start=needle?Math.max(0,text.toLowerCase().indexOf(needle)-100):Math.max(0,text.length-n)
      return (start?'…':'')+text.slice(start,start+n)
    }
    for(const row of db.prepare('SELECT c.title,t.data FROM turns t JOIN chats c ON c.id=t.chat WHERE t.chat<>? AND (? IS NULL OR t.chat=?) AND (? IS NULL OR t.rowid<?) ORDER BY t.rowid DESC').iterate(except,last,last,before,before)){
      const turn=JSON.parse(row.data)
      const reply=turn.items.filter(i=>i.type==='text').map(i=>i.text).join('\n')
      if(!turn.prompt&&!reply)continue
      if(needle&&![turn.prompt,reply,row.title].some(s=>s.toLowerCase().includes(needle)))continue
      out.push({对话:row.title,时间:new Date(turn.time).toLocaleString('zh-CN'),用户:clip(turn.prompt,700),助手:clip(reply,950)})
      if(out.length===(latestOnly?3:8))break
    }
    return out.reverse()
  }
  const memory={
    enabled,notes,add,
    remove:id=>db.prepare('DELETE FROM memories WHERE id=?').run(id),
    recall:(query,id)=>JSON.stringify(excerpts(query,id,false)),
    context:id=>enabled()?{长期记忆:notes().map(n=>n.text),上次对话:excerpts('',id,true)}:null
  }
  function registry() {
    const off = new Set(db.prepare('SELECT name FROM disabled').all().map(row=>row.name))
    const installed = new Map(db.prepare('SELECT * FROM plugins').all().map(row=>[row.name,row]))
    const custom = [...installed.values()].filter(row=>row.definition).map(row=>skillPlugin(JSON.parse(row.definition)))
    const tools = (typeof builtin==='function'?builtin(memory):builtin).map(t=>({...t,enabled:!off.has(t.name)}))
    const plugins = [...catalog,...custom].map(t=>({...t,installed:installed.has(t.name),enabled:!!installed.get(t.name)?.enabled}))
    return {tools,plugins}
  }
  function change({action, name, definition}) {
    const {tools,plugins} = registry()
    if (action === 'import') {
      const item = skillPlugin(definition)
      if (plugins.some(t=>t.name===item.name)) throw Error('同名插件已安装')
      db.prepare('INSERT INTO plugins VALUES (?,1,?)').run(item.name, JSON.stringify(definition))
      return
    }
    if (tools.some(t=>t.name===name) && ['disable','enable'].includes(action)) {
      db.prepare(action==='disable' ? 'INSERT OR IGNORE INTO disabled VALUES (?)' : 'DELETE FROM disabled WHERE name=?').run(name)
      return
    }
    const plugin = plugins.find(t=>t.name===name)
    if (!plugin) throw Error('未找到该插件')
    if (action==='install' && !plugin.installed) db.prepare('INSERT INTO plugins VALUES (?,1,NULL)').run(name)
    else if (action==='remove') db.prepare('DELETE FROM plugins WHERE name=?').run(name)
    else if (plugin.installed && ['enable','disable'].includes(action))
      db.prepare('UPDATE plugins SET enabled=? WHERE name=?').run(Number(action==='enable'),name)
    else throw Error('不支持的操作')
  }
  function chat(id) {
    const row = db.prepare('SELECT * FROM chats WHERE id=?').get(id)
    if (!row) throw Error('找不到该对话')
    const turns = db.prepare('SELECT data FROM turns WHERE chat=? ORDER BY rowid').all(id).map(t=>JSON.parse(t.data))
    return {...row, turns}
  }
  function save(id, turn) {
    const title = (turn.prompt || turn.files[0]?.name || '新对话').replace(/\s+/g,' ').slice(0,42)
    db.exec('BEGIN')
    try {
      db.prepare('INSERT INTO chats VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET updated=excluded.updated').run(id,title,Date.now())
      db.prepare('INSERT INTO turns VALUES (?,?,?)').run(randomUUID(),id,JSON.stringify(turn))
      db.exec('COMMIT')
    } catch (e) { db.exec('ROLLBACK'); throw e }
  }
  return {
    registry, change, chat, save, memory, preference, setPreference, close:()=>db.close(),
    list:()=>db.prepare('SELECT * FROM chats ORDER BY updated DESC').all(),
    search:q=>db.prepare(`SELECT DISTINCT c.* FROM chats c JOIN turns t ON c.id=t.chat
      WHERE instr(lower(c.title),lower(?)) OR instr(lower(json_extract(t.data,'$.prompt')),lower(?))
      OR EXISTS (SELECT 1 FROM json_each(t.data,'$.items') i
        WHERE instr(lower(json_extract(i.value,'$.text')),lower(?)))
      OR EXISTS (SELECT 1 FROM json_each(t.data,'$.files') f
        WHERE instr(lower(json_extract(f.value,'$.name')),lower(?)))
      ORDER BY c.updated DESC LIMIT 80`).all(q,q,q,q),
    remove:id=>db.prepare('DELETE FROM chats WHERE id=?').run(id),
    rename:(id,title)=>db.prepare('UPDATE chats SET title=? WHERE id=?').run(title,id)
  }
}
