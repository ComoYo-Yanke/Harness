export function beginTurn({prompt, files = [], model, guide, thinking}) {
  return {prompt, files, model, guide, thinking, items:[], time:Date.now(), tokens:0}
}

export function applyEvent(turn, e) {
  const items = turn.items
  switch (e.type) {
    case 'memory': turn.memory={count:e.count,recent:e.recent};break
    case 'text':
      if (items.at(-1)?.type === 'text') items.at(-1).text += e.text
      else items.push({type:'text',text:e.text})
      break
    case 'guide': case 'tool': items.push({...e}); break
    case 'result': {
      const step = items.findLast(i=>i.id === e.id)
      if (step) Object.assign(step,{result:e.result, failed:e.failed})
      break
    }
    case 'usage': turn.tokens += e.count; break
    case 'error': turn.error = e.message; break
  }
}
