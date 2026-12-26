import { existsSync, readFileSync } from 'node:fs'
import { join, delimiter, dirname } from 'node:path'
import { homedir } from 'node:os'
import { spawn } from 'node:child_process'

const official = 'https://api.deepseek.com/anthropic'

export function configuration(env = process.env, home = homedir()) {
  if (env.DEEPSEEK_API_KEY) {
    return { base: env.DEEPSEEK_ANTHROPIC_BASE_URL || official, key: env.DEEPSEEK_API_KEY,
      model: env.DEEPSEEK_MODEL || 'deepseek-flash', source: '环境变量' }
  }
  try {
    const local = JSON.parse(readFileSync(join(home, '.claude', 'settings.json'), 'utf8').replace(/^\uFEFF/, '')).env
    const key = local.ANTHROPIC_AUTH_TOKEN || local.ANTHROPIC_API_KEY
    if (key && local.ANTHROPIC_BASE_URL && /^deepseek/i.test(local.ANTHROPIC_MODEL)) {
      return { base: local.ANTHROPIC_BASE_URL, key, model: local.ANTHROPIC_MODEL, source: 'Claude Code 本机配置' }
    }
  } catch { /* Setup remains available without a local Claude installation. */ }
  return { base: official, model: 'deepseek-flash', source: '未配置' }
}

export function officialConfig(key, model) {
  if (!/^[\x21-\x7e]{5,512}$/.test(key || '') || !['deepseek-flash','deepseek-v4-pro'].includes(model))
    throw Error('请填写有效的 DeepSeek API Key 并选择模型')
  return { base: official, key, model, source: '临时 API Key' }
}

export function findClaude() {
  const paths = [dirname(process.execPath), join(homedir(), '.local','bin'), ...(process.env.PATH || '').split(delimiter)]
  for (const dir of paths.filter(Boolean)) {
    const native = join(dir, process.platform === 'win32' ? 'claude.exe' : 'claude')
    if (existsSync(native)) return [native]
    const npm = join(dir, 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js')
    if (existsSync(npm)) return [process.execPath, npm]
  }
}

export async function planWithClaude(command, input, cwd, signal) {
  if (!command) throw Error('未检测到 Claude Code')
  const [executable, ...args] = command
  args.push('-p', '--output-format', 'json', '--tools', '', '--no-session-persistence',
    '--strict-mcp-config', '--disable-slash-commands', '--permission-mode', 'dontAsk',
    '--setting-sources', 'user', '--system-prompt',
    '你是任务规划助手。根据任务和可用工具，给执行模型一份不超过 180 字的中文行动建议。只规划，不执行，不展示思维过程。')
  const env = { ...process.env, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' }
  delete env.CLAUDECODE
  delete env.DEEPSEEK_API_KEY
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { cwd, env, windowsHide: true,
      signal: AbortSignal.any([signal, AbortSignal.timeout(90000)]), stdio: ['pipe','pipe','ignore'] })
    let out = ''
    child.stdout.setEncoding('utf8').on('data', data => {
      out += data
      if (out.length > 1024 * 1024) child.kill()
    })
    child.on('error', () => reject(Error('无法启动 Claude Code 或规划超时')))
    child.on('close', code => {
      try {
        const result = JSON.parse(out)
        if (code || result.is_error || !result.result?.trim()) throw Error()
        resolve(result.result.trim().slice(0, 2000))
      } catch { reject(Error('Claude Code 规划失败，请检查本机 CLI 登录和模型配置')) }
    })
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
}

const httpErrors = {
  400: '模型不接受当前参数，请检查模型名称，或尝试关闭深度思考',
  401: '密钥无效或已过期，请检查连接设置',
  402: '模型账户余额不足', 403: '当前凭据没有模型访问权限',
  404: '未找到模型或 Messages 接口，请检查服务地址',
  413: '上下文超过服务限制，请缩短消息', 429: '请求过于频繁或额度已用完，请稍后再试'
}

export async function complete(config, {system, messages, tools, thinking, signal, onText}) {
  if (!config.key) throw Error('请先在设置中连接 DeepSeek')
  const url = new URL(config.base.replace(/\/+$/, '') + '/v1/messages')
  if (url.protocol !== 'https:' && !['localhost','127.0.0.1','[::1]'].includes(url.hostname))
    throw Error('远端模型服务必须使用 HTTPS')
  const response = await fetch(url, {
    method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(180000)]),
    headers: { 'Content-Type': 'application/json', 'anthropic-version': '2023-06-01',
      Authorization: 'Bearer ' + config.key },
    body: JSON.stringify({ model: config.model, max_tokens: 8192, stream: true, system, messages,
      thinking: thinking ? {type:'enabled', budget_tokens:4096} : {type:'disabled'},
      ...(tools.length && { tools }) })
  }).catch(e => {
    if (e.name === 'TimeoutError') throw Error('模型请求超时')
    throw Error('无法连接模型服务，请检查网络和服务地址')
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw Error(`${httpErrors[response.status] || '模型服务暂时不可用'}（HTTP ${response.status}）`)
  }
  if (response.headers.get('content-type')?.includes('application/json')) {
    const result = await response.json()
    if (!Array.isArray(result.content)) throw Error('模型未返回有效内容')
    for (const part of result.content) if (part.type === 'text') onText(part.text)
    return result
  }
  return readEvents(response.body, onText)
}

// Rebuild the entire assistant turn, including provider-only thinking/signature
// blocks needed by some services on round trips. Only public text reaches the UI.
export async function readEvents(body, onText) {
  const content = [], inputs = new Map()
  let buffer = '', usage = {}, stop_reason
  for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk
    const lines = buffer.split('\n')
    buffer = lines.pop()
    for (const line of lines) {
      if (!line.startsWith('data:')) continue
      const raw = line.slice(5).trim()
      if (!raw || raw === '[DONE]') continue
      const {type, index, content_block, delta, message, error, usage: count} = JSON.parse(raw)
      if (error || type === 'error') throw Error('模型服务返回错误，稍后可重试')
      if (type === 'message_start') usage = message.usage || {}
      if (type === 'content_block_start') {
        content[index] = content_block
        if (content_block.type === 'text' && content_block.text) onText(content_block.text)
      }
      if (type === 'content_block_delta') {
        const part = content[index]
        if (delta.type === 'text_delta') { part.text += delta.text; onText(delta.text) }
        if (delta.type === 'thinking_delta') part.thinking += delta.thinking
        if (delta.type === 'signature_delta') part.signature = (part.signature || '') + delta.signature
        if (delta.type === 'input_json_delta') inputs.set(index, (inputs.get(index) || '') + delta.partial_json)
      }
      if (type === 'message_delta') {
        stop_reason = delta.stop_reason
        usage = { ...usage, ...count }
      }
      if (type === 'message_stop') {
        for (const [i, json] of inputs) if (json.trim()) {
          try { content[i].input = JSON.parse(json) }
          catch { throw Error('模型生成的工具参数不完整，请重试') }
        }
        return {content, usage, stop_reason}
      }
    }
  }
  throw Error('模型连接提前结束，请重试')
}
