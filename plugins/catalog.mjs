import { parse } from 'csv-parse/sync'
import { tool } from '../lib/tools.mjs'

function summarizeCSV(data) {
  const [headers, ...rows] = parse(data, {bom:true,skip_empty_lines:true, max_record_size:120000})
  if (!headers?.length) throw Error('CSV 缺少表头')
  if (headers.length > 120) throw Error('最多支持 120 列')
  const summary = headers.map((name,index)=>{
    const values = rows.map(row=>row[index].trim()).filter(Boolean)
    const column = {列名:name, 空值:rows.length-values.length, 不重复值:new Set(values).size}
    if (values.length && values.every(n=>Number.isFinite(Number(n)))) {
      const numbers = values.map(Number)
      column.合计 = numbers.reduce((a,b)=>a+b,0)
      column.均值 = column.合计/numbers.length
      column.最小值 = numbers.reduce((a,b)=>Math.min(a,b))
      column.最大值 = numbers.reduce((a,b)=>Math.max(a,b))
    }
    return column
  })
  return JSON.stringify({数据行数:rows.length, 列统计:summary, 示例:rows.slice(0,3)},null,2)
}

export function catalog(workspace) {
  return [
    tool('csv_summary','CSV 数据分析','统计 CSV 的行数、空值、数值范围、总和与均值。',{path:'工作区 CSV 路径'},
      ({path})=>summarizeCSV(workspace.read(path))),
    tool('text_stats','文本统计','分析字数、字符、英文单词、段落和预估阅读时间。',{text:'待分析的文本'},
      ({text})=>{
        const 汉字 = text.match(/\p{Script=Han}/gu)?.length || 0
        const 英文单词 = text.match(/[a-zA-Z]+(?:['-][a-zA-Z]+)*/g)?.length || 0
        return JSON.stringify({汉字, 英文单词, 字符数:[...text].length,
          段落数:text.split(/\n\s*\n/).filter(s=>s.trim()).length,
          预计阅读分钟: Math.ceil(汉字/400 + 英文单词/220)})
      }),
    tool('json_format','JSON 助手','校验并格式化 JSON，按字段路径提取内容。',{json:'JSON 字符串','field?':'点分路径，例如 items.0.title'},
      ({json,field})=>{
        let data
        try { data = JSON.parse(json) } catch { throw Error('无效的 JSON 格式') }
        if (field) for (const key of field.split('.')) {
          if (data == null || !Object.hasOwn(data,key)) throw Error('未找到指定字段')
          data = data[key]
        }
        return JSON.stringify(data,null,2)
      }),
    tool('unit_convert','单位换算','在常用长度、质量、温度和数据容量单位间换算。',{
      amount:'数值',from:'单位 mm cm m km in ft g kg lb °C °F B KiB MiB GiB',to:'目标单位'},
      ({amount,from,to})=>{
        const groups = [{mm:0.001,cm:.01,m:1,km:1000,in:.0254,ft:.3048},{g:1,kg:1000,lb:453.59237},
          {B:1,KiB:1024,MiB:1048576,GiB:1073741824},{'°C':1,'°F':1}]
        const group = groups.find(g=>Object.hasOwn(g,from)&&Object.hasOwn(g,to))
        const n = Number(amount)
        if (!group || !Number.isFinite(n)) throw Error('无效的数值或不兼容的单位')
        const result = from === to ? n : from === '°C' ? n * 1.8+32 : from === '°F' ? (n-32)/1.8 : n*group[from]/group[to]
        return Number(result.toPrecision(12)) + ' ' + to
      })
  ]
}

// JSON imports are data-only skill plugins. Their instructions are retrieved
// through a tool call, never loaded as JS or interpolated into a shell.
export function skillPlugin(def) {
  const valid = (s,max)=>typeof s === 'string' && s.trim() && s.length <= max
  if (def?.type !== 'skill' || !valid(def.id,36) || !/^[a-z][a-z0-9_]+$/.test(def.id)
    || !valid(def.name,32) || !valid(def.description,160) || !valid(def.instructions,8000))
    throw Error('无效的技能插件，请参考示例 JSON 文件')
  return tool('skill_'+def.id,def.name,def.description,{},()=>def.instructions,{custom:true})
}
