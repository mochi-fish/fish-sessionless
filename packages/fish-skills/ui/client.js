// DSH「设置」里的「技能点头」一页：看有哪些没点过头的，点启用或停用。
// 不自动刷新：主人看着的这份，和点下去认的那份，必须是同一份。
window.__ModuleLoader__.load({
  id: '@mochi-fish/fish-skills', // 要和 package.json 的包名一样
  factory: require => {
    const { createElement: h, useEffect, useState } = require('react')
    const PAINT = { '+': 'rgba(46, 160, 67, .25)', '-': 'rgba(248, 81, 73, .25)' }

    async function call(action, body) {
      const res = await fetch('/fish-skills/' + action, {
        credentials: 'same-origin', cache: 'no-store',
        ...body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
      })
      const data = await res.json().catch(() => ({ error: '插件没答话。' }))
      if (!res.ok) throw new Error(data.error)
      return data
    }
    const button = (text, onClick, label) => h('button', {
      type: 'button', onClick, 'aria-label': label,
      style: { font: 'inherit', color: 'inherit', padding: '4px 12px', borderRadius: 6, border: '1px solid currentColor', background: 'transparent', cursor: 'pointer' },
    }, text)
    const file = ({ path, lines }) => h('div', { key: path },
      h('div', { style: { fontWeight: 600, margin: '8px 0 4px' } }, `${path}（${lines.length} 行）`),
      h('pre', { style: { margin: 0, padding: 8, maxHeight: 360, overflow: 'auto', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 12, border: '1px solid rgba(128, 128, 128, .4)', borderRadius: 6 } },
        lines.map(([mark, text], i) => h('div', { key: i, style: { background: PAINT[mark] } }, mark === ' ' ? text || ' ' : mark + ' ' + text))))

    function SkillsSection() {
      const [state, setState] = useState()
      const [error, setError] = useState()
      const run = (action, body) => call(action, body).then(s => {
        // 点完一个，别的卡片留着主人看过的那份，不然下一下点的就是没看过的
        setState(old => body ? { ...s, skills: s.skills.map(x => x.name !== body.name && old.skills.find(o => o.name === x.name) || x) } : s)
        setError()
      }, err => setError({ name: body?.name, text: err.message }))
      useEffect(() => { run('state') }, [])
      const card = s => {
        const word = { new: s.path ? s.others ? '别处找到的，别的会话照常能用，主会话看不见' : '别处找到的，没点过头，看不见' : s.problem ? '还没写对' : '等你点头', changed: '在用旧的那版，新的等你点头', on: '在用' }[s.state]
        return h('section', { key: s.name, 'aria-label': s.name, style: { display: 'grid', gap: 6, padding: 12, border: '1px solid rgba(128, 128, 128, .4)', borderRadius: 8 } },
          h('div', null, h('strong', null, s.name), '　' + word + (s.at ? `（${new Date(s.at).toLocaleString()} 点的头）` : '')),
          s.path && h('div', { style: { opacity: .7, overflowWrap: 'anywhere' } }, s.path),
          s.description && h('div', null, s.description),
          s.problem && h('div', { role: 'alert' }, '有问题：' + s.problem),
          s.files && h('details', { open: s.state !== 'on' }, h('summary', { style: { cursor: 'pointer' } }, s.state === 'changed' ? '改了什么（绿的是新加，红的是去掉）' : '全部内容'), s.files.map(file)),
          h('div', { style: { display: 'flex', gap: 8 } },
            s.hash && s.state !== 'on' && button(s.live ? '换成新的' : '启用', () => run('approve', { name: s.name, hash: s.hash }), '启用 ' + s.name),
            s.live && button('停用', () => run('stop', { name: s.name }), '停用 ' + s.name)),
          error?.name === s.name && h('div', { role: 'alert' }, error.text))
      }
      return h('div', { style: { display: 'grid', gap: 12, fontSize: 14, lineHeight: 1.6 } },
        h('div', null, '这里的技能要你看过、点了启用，主会话才能用。启用的是你看到的这一份，之后草稿或文件再被改，不会跟着变。'),
        state?.notes?.map(text => h('div', { key: text, role: 'note', style: { padding: '8px 12px', border: '1px solid rgba(210, 153, 34, .6)', borderRadius: 8, overflowWrap: 'anywhere' } }, text)),
        state?.broken && h('div', { role: 'alert' }, '点头的记录对不上，可能被改过，原来启用的已经全部停了。看过再重新点。'),
        !state ? '正在读取…' : state.skills.length ? state.skills.map(card) : `还没有。写好的草稿会出现在这里，放在 ${state.drafts}。`,
        h('div', null, button('刷新', () => run('state')), error && !error.name && h('div', { role: 'alert' }, error.text)))
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.effect(() => ctx.slots.inject('settings.section', () =>
          ctx.slots.register({ name: 'settings.section', id: 'fish-skills', order: 9, label: () => '技能点头' }, SkillsSection), 'fish-skills settings'), 'fish-skills settings')
      },
    }
  },
})
