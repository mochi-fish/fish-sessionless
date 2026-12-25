// DSH「设置」里的「直播」一页：看要开着的东西开没开，点一下打开，再点一下进控制台。
// 只在 DSH 自己的窗口里跑，用 DSH 的登录；认不出的 DSH 版本就不挂，不影响直播。
window.__ModuleLoader__.load({
  id: '@mochi-fish/fish-live', // 要和 package.json 的包名一样
  factory: require => {
    const { createElement: h, useEffect, useState } = require('react')
    const STATUS = { up: '开着', slow: '没答话，可能在忙', starting: '正在开…', retry: '没开成，过会儿再试', down: '没开', checking: '正在看…' }
    const PHASE = { off: '没在播', starting: '正在开播', live: '直播中', muted: '已闭嘴' }

    async function call(action, body) {
      const res = await fetch('/fish-live/panel/' + action, {
        credentials: 'same-origin', cache: 'no-store',
        ...body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
      })
      const data = await res.json().catch(() => ({ error: '直播插件没答话。' }))
      if (!res.ok) throw new Error(data.error)
      return data
    }

    function LiveSection() {
      const [state, setState] = useState()
      const [error, setError] = useState('')
      const [offline, setOffline] = useState('')
      const refresh = () => call('state').then(s => { setState(s); setOffline('') }, err => setOffline(err.message))
      useEffect(() => {
        refresh()
        const timer = setInterval(refresh, 2000)
        return () => clearInterval(timer)
      }, [])
      const act = (action, body = {}) => () => call(action, body).then(() => { setError(''); return refresh() }, err => setError(err.message))
      const button = (text, action, body, label) => h('button', {
        type: 'button', onClick: act(action, body), 'aria-label': label,
        style: { font: 'inherit', color: 'inherit', padding: '4px 12px', borderRadius: 6, border: '1px solid currentColor', background: 'transparent', cursor: 'pointer' },
      }, text)
      const { items = [], error: wrong } = state?.services ?? {}
      return h('div', { style: { display: 'grid', gap: 12, fontSize: 14, lineHeight: 1.6 } },
        h('div', null, state ? PHASE[state.phase] : '正在读取…'),
        ...items.map(i => h('div', { key: i.id, style: { display: 'flex', gap: 8, alignItems: 'center' } },
          h('span', { style: { flex: 1 } }, `${i.name}：${STATUS[i.status] ?? `等「${i.needs}」先开`}${i.keep ? '（自动）' : ''}${i.error ? ' ' + i.error : ''}`),
          i.status === 'down' && button('打开', 'service-start', { id: i.id }, '打开' + i.name))),
        h('div', { style: { display: 'flex', gap: 8 } },
          items.some(i => i.status === 'down') && button('全部打开', 'service-all'),
          button('打开控制台', 'browse')),
        (offline || error || wrong) && h('div', { role: 'alert' }, offline || error || wrong))
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.effect(() => ctx.slots.inject('settings.section', () =>
          ctx.slots.register({ name: 'settings.section', id: 'fish-live', order: 8, label: () => '直播' }, LiveSection), 'fish-live settings'), 'fish-live settings')
      },
    }
  },
})
