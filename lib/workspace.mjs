import { mkdirSync, realpathSync, lstatSync, readdirSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs'
import { resolve, join, relative, sep, dirname, isAbsolute, parse } from 'node:path'
import { randomUUID } from 'node:crypto'

const invalidName = /[<>:"|?*\x00-\x1f]|[. ]$|^\s*\.|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i
const secretFile = /^(?:id_rsa|id_ed25519)$|\.(?:pfx|pem|key|p12|kdbx)$/i
const maxSize = 1024 * 512
function validName(name) {
  return name && !invalidName.test(name) && !secretFile.test(name) && name.toLowerCase() !== 'node_modules'
}

export function saveAtomic(file, content) {
  const temp = join(dirname(file), '.' + randomUUID() + '.tmp')
  writeFileSync(temp, content, { flag: 'wx', mode: 0o600 })
  try { renameSync(temp, file) }
  catch (error) { unlinkSync(temp); throw error }
}

export function absolutePath(input) {
  if (typeof input!=='string'||!isAbsolute(input)||/^[\\/]{2}|[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(input)
    || (process.platform==='win32' && !/^[a-z]:[\\/]/i.test(input))) throw Error('请使用本机的完整绝对路径')
  return resolve(input)
}

export function createWorkspace(root,existing=false) {
  if(existing){
    root=absolutePath(root)
    if(!lstatSync(root,{throwIfNoEntry:false})?.isDirectory())throw Error('请选择已存在的本地目录')
  } else mkdirSync(root, { recursive: true })
  root = realpathSync(root)
  function locate(name, writing = false) {
    if (typeof name !== 'string' || name.length > 350) throw Error('文件路径不正确')
    if ((!name || name === '.') && !writing) return root
    const normalized = name.replace(/\\/g, '/').replace(/^\.\//, '')
    const pieces = (writing ? normalized : normalized.replace(/\/$/, '')).split('/')
    if (!pieces.every(validName) || pieces.length > 15) throw Error('只能访问工作区内的普通文件和目录')
    let target = root
    for (const part of pieces) {
      target = resolve(target, part)
      const stat = lstatSync(target, {throwIfNoEntry:false})
      if (!stat) {
        if (!writing) throw Error('未找到文件或目录')
        continue
      }
      if (stat.isSymbolicLink() || (stat.isFile() && stat.nlink > 1) || (!stat.isDirectory() && !stat.isFile()))
        throw Error('不能访问链接或特殊文件')
      const rel = relative(root, realpathSync(target))
      if (!rel || rel.split(sep)[0] === '..' || rel.includes(':')) throw Error('超出工作区')
    }
    return target
  }
  function list(path = '') {
    const dir = locate(path)
    if (!lstatSync(dir).isDirectory()) throw Error('请选择一个目录')
    return readdirSync(dir, {withFileTypes:true})
      .filter(e => validName(e.name) && (e.isFile() || e.isDirectory()) && !e.isSymbolicLink())
      .slice(0, 300).map(e => ({name:e.name, directory:e.isDirectory()}))
      .sort((a,b) => Number(b.directory)-Number(a.directory) || a.name.localeCompare(b.name))
  }
  function read(path) {
    const file = locate(path)
    const stat = lstatSync(file)
    if (!stat.isFile() || stat.size > maxSize) throw Error('只能读取 512 KB 以内的文本文件')
    const content = readFileSync(file)
    if (content.includes(0)) throw Error('不支持二进制文件')
    return new TextDecoder('utf-8', {fatal:true}).decode(content)
  }
  function write(path, content, overwrite = false) {
    if (typeof content !== 'string' || content.includes('\0') || Buffer.byteLength(content) > maxSize)
      throw Error('文件内容必须是 512 KB 以内的纯文本')
    const file = locate(path, true)
    if (!overwrite && lstatSync(file, {throwIfNoEntry:false})) throw Error('文件已存在，请先改名')
    mkdirSync(dirname(file), { recursive:true })
    if (overwrite) saveAtomic(locate(path,true), content)
    else writeFileSync(locate(path,true), content, {flag:'wx', mode:0o600})
    return '已保存到工作区 ' + path
  }
  function search(query, path='') {
    if (!query?.trim()) throw Error('请提供搜索词')
    const matches = [], dirs = [path && path!=='.'?path.replace(/[\\/]+$/,'')+'/':'']
    let remaining = 400
    while (dirs.length && remaining > 0) {
      const dir = dirs.shift()
      for (const entry of list(dir)) {
        if (--remaining < 0) break
        const path = dir + entry.name
        if (entry.directory) { dirs.push(path+'/'); continue }
        try {
          const lines = read(path).split(/\r?\n/)
          for (let i = 0; i < lines.length; i++) {
            if (lines[i].toLowerCase().includes(query.toLowerCase()))
              matches.push(`${path}:${i+1}: ${lines[i].slice(0,200)}`)
            if (matches.length >= 50) return matches.join('\n')
          }
        } catch { /* skip unreadable files */ }
      }
    }
    return matches.join('\n') || '未找到匹配项'
  }
  function directory(path=''){
    const dir=locate(path)
    if(!lstatSync(dir).isDirectory())throw Error('运行目录无效')
    return dir
  }
  return {root, list, read, search, write,directory}
}

// An absolute path is resolved separately after the user approves this call.
// Browser file endpoints only use the selected workspace.
export function fileTarget(workspace,path=''){
  if(!isAbsolute(path))return {ws:workspace,path}
  const target=absolutePath(path)
  const base=parse(target).root
  return {ws:createWorkspace(base,true),path:relative(base,target)}
}
