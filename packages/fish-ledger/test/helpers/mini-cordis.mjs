// mini-cordis.mjs — 轻量自包含宿主钩子桩，供 fish-ledger 单元测试在不依赖外部宿主仓库时模拟插件管线。
export function createMiniContext({ toolsView = new Map() } = {}) {
  const listeners = new Map()
  const disposers = []

  const getList = (ev) => {
    let arr = listeners.get(ev)
    if (!arr) {
      arr = []
      listeners.set(ev, arr)
    }
    return arr
  }

  const tools = {
    get: (name) => toolsView.get(name),
    view: () => ({ visible: toolsView, restrictableNames: new Set() }),
    register(def) {
      if (def && typeof def.name === 'string') {
        toolsView.set(def.name, def)
        return () => { toolsView.delete(def.name) }
      }
      return () => {}
    },
  }

  const ctx = {
    tools,
    on(event, fn, opts) {
      const arr = getList(event)
      if (opts && opts.prepend) arr.unshift(fn)
      else arr.push(fn)
      return () => {
        const idx = arr.indexOf(fn)
        if (idx >= 0) arr.splice(idx, 1)
      }
    },
    effect(fn) {
      const cleanup = fn()
      if (typeof cleanup === 'function') disposers.push(cleanup)
    },
    emitSessionEvent(session, event) {
      for (const fn of [...getList('session/event')]) {
        try { fn(session, event) } catch { /* 宿主旁观口吞掉异常 */ }
      }
    },
    async runPreExecute(exec, innerDecision = { kind: 'allow' }) {
      const arr = [...getList('tools/pre-execute')]
      let i = 0
      const next = async () => (i < arr.length ? arr[i++](exec, next) : innerDecision)
      return next()
    },
    async runExecute(exec, impl = async () => ({ content: [{ type: 'text', text: 'ok' }], isError: false })) {
      const arr = [...getList('tools/execute')]
      let i = 0
      const next = async () => (i < arr.length ? arr[i++](exec, next) : impl(exec))
      return next()
    },
    emitResult(exec, result) {
      for (const fn of [...getList('tools/result')]) {
        try { fn(exec, result) } catch { /* 宿主兜住 */ }
      }
    },
    async runPostExecute(exec, result, baseDecision) {
      const init = baseDecision ?? { kind: 'accept', content: result?.content }
      const arr = [...getList('tools/post-execute')]
      let i = 0
      const next = async () => (i < arr.length ? arr[i++](exec, result, next) : init)
      return next()
    },
    dispose() {
      while (disposers.length > 0) {
        const fn = disposers.pop()
        try { fn() } catch { /* */ }
      }
      listeners.clear()
    },
  }

  return ctx
}
