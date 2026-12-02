/**
 * fish-bridge 的审批面板：教学模式（桥第 35 条）开着时，大肥鱼会话顶上的「审批」标签。
 *
 * - 不是 ESM，是自注册脚本：window.__ModuleLoader__.load({ id: <包名>, factory })。id 必须和 package.json 的 name 一样。
 * - 标签挂在 conversation.view 上（和 对话 / 轨迹 / 上下文 这些标签一排）。这个槽没有按会话隐藏的开关，
 *   所以往 conversation.input.left 塞一个看不见的探针，拿 sessionId 问桥是不是她的会话，是才挂上。
 * - 数据都走桥挂的 /api/fish-bridge/teach：GET /state、POST /mode（开关）、POST /act（放行 / 建议 / 不发了 / 再送一次）。
 *   接口要 DSH 的主人身份（auth: 'required'），面板只带同源的 cookie、只发 JSON。标签开着时每 2 秒刷一次；没有推送。
 * - 面板上称呼主人用 /state 回来的 fullName，没有就用叫法 label，都没有写「主人」：和桥送给她的那句「X觉得这样表达更好」对得上。
 */
window.__ModuleLoader__.load({
  id: '@mochi-fish/fish-bridge',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback, useRef } = React

    // 和桥里挂接口的路径是同一个值；改一边要改另一边
    const API = '/api/fish-bridge/teach'
    // 面板上怎么称呼主人：全名 → 叫法 → 「主人」；只认短的单行字，别的一律当没有
    const ownerName = (st) => {
      for (const v of [st && st.fullName, st && st.label]) {
        if (typeof v === 'string' && v.trim() !== '' && v.length <= 32 && !/[\r\n]/.test(v)) return v.trim()
      }
      return '主人'
    }
    const asJson = async (res) => {
      let body = null
      try { body = await res.json() } catch { /* 不是 JSON */ }
      if (res.ok) return body
      const why = body && typeof body.error === 'string' ? body.error
        : res.status === 401 ? '没登录'
          : res.status === 403 ? '宿主认的不是主人的身份'
            : res.status === 503 ? '桥拿不到宿主的鉴权，接口没开' : ''
      const err = new Error('HTTP ' + res.status + (why ? '：' + why : ''))
      err.status = res.status
      throw err
    }
    const jget = async (p) => asJson(await fetch(API + p, { credentials: 'same-origin', cache: 'no-store' }))
    const jpost = async (p, body) => asJson(await fetch(API + p, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body || {}),
    }))

    const pad = (n) => String(n).padStart(2, '0')
    const clock = (at) => { const d = new Date(at); return (d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) }
    const ago = (now, at) => {
      const s = Math.max(0, Math.round((now - at) / 1000))
      if (s < 60) return s + ' 秒前'
      if (s < 3600) return Math.floor(s / 60) + ' 分钟前'
      if (s < 86400) return Math.floor(s / 3600) + ' 小时前'
      return Math.floor(s / 86400) + ' 天前'
    }
    // 「润：」是她给回复器的记号；你写的那句不交回复器，预填和比较时都去掉它
    const stripRun = (s) => String(s || '').replace(/^\s*润[：:]\s*/, '').trim()
    // 没写完的建议按条目存在这里：标签被宿主重挂、换会话再回来都不丢
    const drafts = new Map()
    const STATE = {
      pending: '等你审', sending: '正在发', sent: '放行了，已发', dropped: '没让发', suggested: '建议还没送到她',
      asked: '等她选', picking: '她选了，正在发', done: '她选完了', unsure: '不知道发出去没有', expired: '她没选，过期了',
    }
    const PICK = { owner: '发了你的那句', rewrite: '她重写了一句发的', mine: '还是发了她原来那句', none: '没发' }

    const CSS = `
[data-lbt] { height: 100%; overflow: auto; padding: 14px 18px 40px; box-sizing: border-box; font-size: 13px; line-height: 1.6; color: inherit; }
[data-lbt] * { box-sizing: border-box; }
[data-lbt-top] { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 4px; }
[data-lbt-title] { font-size: 15px; font-weight: 600; }
[data-lbt-hint] { opacity: .65; font-size: 12px; margin: 2px 0 12px; }
[data-lbt-h] { font-weight: 600; margin: 18px 0 8px; opacity: .85; }
[data-lbt-card] { border: 1px solid rgba(127,127,127,.35); border-radius: 8px; padding: 10px 12px; margin-bottom: 10px; }
[data-lbt-meta] { display: flex; gap: 8px; flex-wrap: wrap; font-size: 12px; opacity: .7; margin-bottom: 6px; }
[data-lbt-tag] { border: 1px solid rgba(127,127,127,.45); border-radius: 999px; padding: 0 7px; font-size: 11px; }
[data-lbt-tag="warn"] { border-color: rgba(220,140,40,.8); }
[data-lbt-text] { white-space: pre-wrap; word-break: break-word; margin: 4px 0; padding: 6px 8px; border-radius: 6px; background: rgba(127,127,127,.10); }
[data-lbt-label] { font-size: 12px; opacity: .7; margin-top: 6px; }
[data-lbt-ctx] { font-size: 12px; opacity: .75; margin: 4px 0; }
[data-lbt-ctx] div { white-space: pre-wrap; word-break: break-word; }
[data-lbt] textarea { width: 100%; min-height: 64px; margin-top: 6px; padding: 6px 8px; border-radius: 6px; border: 1px solid rgba(127,127,127,.45);
  background: transparent; color: inherit; font: inherit; resize: vertical; }
[data-lbt-row] { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
[data-lbt] button { font: inherit; font-size: 12px; padding: 4px 12px; border-radius: 6px; border: 1px solid rgba(127,127,127,.5); background: transparent; color: inherit; cursor: pointer; }
[data-lbt] button:disabled { opacity: .4; cursor: default; }
[data-lbt] button[data-main] { border-color: rgba(60,140,240,.9); }
[data-lbt-err] { color: rgb(220,80,60); font-size: 12px; margin-top: 6px; white-space: pre-wrap; }
[data-lbt-empty] { opacity: .6; font-size: 12px; }
[data-lbt] details summary { cursor: pointer; font-size: 12px; opacity: .7; }
`

    const Text = ({ label, text }) => h(React.Fragment, null,
      label ? h('div', { 'data-lbt-label': '' }, label) : null,
      h('div', { 'data-lbt-text': '' }, text))

    const Meta = ({ it, now }) => h('div', { 'data-lbt-meta': '' },
      h('span', null, it.id),
      h('span', null, it.where + '（' + it.address + '）'),
      h('span', { title: clock(it.at) }, '她写于 ' + ago(now, it.at)),
      h('span', { 'data-lbt-tag': '' }, STATE[it.state] || it.state),
      it.replier ? h('span', { 'data-lbt-tag': '', title: '她在开头写了「润：」，放行后照样交给回复器顺一句' }, '润') : null,
      it.others ? h('span', { 'data-lbt-tag': 'warn', title: '引起她这一轮的有别人的话（群友、游戏里的人、别的 AI…）' }, '别人的话引起的') : null)

    const Context = ({ it }) => (it.context && it.context.length > 0)
      ? h('details', null, h('summary', null, '她写之前群里的 ' + it.context.length + ' 句'),
        h('div', { 'data-lbt-ctx': '' }, it.context.map((l, i) => h('div', { key: i }, clock(l.at).slice(-5) + ' ' + l.who + '：' + l.text))))
      : null

    function Pending({ it, now, reload, owner }) {
      const [draft, setDraftState] = useState(() => (drafts.has(it.id) ? drafts.get(it.id) : stripRun(it.text)))
      const setDraft = (v) => { drafts.set(it.id, v); setDraftState(v) }
      const [busy, setBusy] = useState('')
      const [err, setErr] = useState('')
      const act = (action) => {
        setBusy(action); setErr('')
        jpost('/act', { id: it.id, action, text: action === 'suggest' ? draft : undefined })
          .then(() => { drafts.delete(it.id); reload() }, (e) => setErr(e.message))
          .finally(() => setBusy(''))
      }
      const same = stripRun(draft) === stripRun(it.text)
      if (it.state === 'sending') {
        return h('div', { 'data-lbt-card': '' }, h(Meta, { it, now }), h(Text, { label: '她要发的', text: it.text }),
          h('div', { 'data-lbt-label': '' }, '正在发…'))
      }
      return h('div', { 'data-lbt-card': '' },
        h(Meta, { it, now }),
        h(Context, { it }),
        h(Text, { label: '她要发的', text: it.text }),
        it.ja ? h('details', null, h('summary', null, '她写的日语'), h('div', { 'data-lbt-text': '' }, it.ja)) : null,
        h('div', { 'data-lbt-label': '' }, '你觉得怎么说更好（改了才能送给她；会标「' + owner + '觉得这样表达更好」）'),
        h('textarea', { value: draft, onChange: (e) => setDraft(e.target.value), disabled: busy !== '' }),
        h('div', { 'data-lbt-row': '' },
          h('button', { 'data-main': '', disabled: busy !== '', onClick: () => act('approve') }, busy === 'approve' ? '发送中…' : '放行（照她写的发）'),
          h('button', { disabled: busy !== '' || draft.trim() === '' || same, onClick: () => act('suggest') }, busy === 'suggest' ? '送去中…' : '把建议给她'),
          h('button', { disabled: busy !== '', onClick: () => { if (window.confirm('这句不发了？下一条消息送进她会话时，她会知道你没让发。')) act('drop') } }, '不发了')),
        it.error ? h('div', { 'data-lbt-err': '' }, it.error) : null,
        err ? h('div', { 'data-lbt-err': '' }, err) : null)
    }

    function Waiting({ it, now, reload }) {
      const [busy, setBusy] = useState(false)
      const [err, setErr] = useState('')
      const resend = () => {
        setBusy(true); setErr('')
        jpost('/act', { id: it.id, action: 'resend' }).then(() => reload(), (e) => setErr(e.message)).finally(() => setBusy(false))
      }
      return h('div', { 'data-lbt-card': '' },
        h(Meta, { it, now }),
        h(Text, { label: '她原来写的', text: it.text }),
        it.suggestion ? h(Text, { label: '你的写法', text: it.suggestion }) : null,
        it.state === 'suggested' ? h('div', { 'data-lbt-row': '' }, h('button', { disabled: busy, onClick: resend }, busy ? '送去中…' : '再送给她一次')) : null,
        it.pairError ? h('div', { 'data-lbt-err': '' }, '表达对照.md：' + it.pairError) : null,
        it.error ? h('div', { 'data-lbt-err': '' }, it.error) : null,
        err ? h('div', { 'data-lbt-err': '' }, err) : null)
    }

    function Done({ it, now }) {
      return h('div', { 'data-lbt-card': '' },
        h(Meta, { it, now }),
        h(Text, { label: '她原来写的', text: it.text }),
        it.suggestion ? h(Text, { label: '你的写法', text: it.suggestion }) : null,
        it.pick ? h('div', { 'data-lbt-label': '' }, '她选的：' + (PICK[it.pick] || it.pick) + (it.pickedAt ? '（' + ago(now, it.pickedAt) + '）' : '')) : null,
        it.pick === 'rewrite' && it.rewrite ? h(Text, { label: '她重写的', text: it.rewrite }) : null,
        it.reason ? h(Text, { label: it.pick === 'mine' ? '她为什么还是发原来那句' : '她写的理由', text: it.reason }) : null,
        it.diff ? h(Text, { label: '她写的差在哪儿', text: it.diff }) : null,
        (() => {
          // 实际发出去的那句：只在跟该发的那句（去掉「润：」）不一样时显示；回复器真改过才说「回复器顺过」
          const base = it.pick === 'owner' ? it.suggestion : it.pick === 'rewrite' ? it.rewrite : it.text
          if (!it.sentText || stripRun(base) === it.sentText) return null
          return h(Text, { label: it.replierUsed ? '实际发出去的（回复器顺过）' : '实际发出去的', text: it.sentText })
        })(),
        it.pairError ? h('div', { 'data-lbt-err': '' }, '表达对照.md：' + it.pairError) : null,
        it.error ? h('div', { 'data-lbt-err': '' }, it.error) : null)
    }

    function TeachTab() {
      const [st, setSt] = useState(null)
      const [err, setErr] = useState('')
      const [busy, setBusy] = useState(false)
      const alive = useRef(true)
      const load = useCallback(() => jget('/state').then(
        (r) => { if (alive.current) { setSt(r); setErr('') } },
        (e) => { if (alive.current) setErr(e.message) }), [])
      useEffect(() => {
        alive.current = true
        load()
        const t = setInterval(load, 2000)
        return () => { alive.current = false; clearInterval(t) }
      }, [load])
      const toggle = () => {
        if (!st) return
        setBusy(true)
        jpost('/mode', { on: !st.on }).then(() => load(), (e) => setErr(e.message)).finally(() => setBusy(false))
      }
      const items = st && Array.isArray(st.items) ? st.items : []
      const now = st && st.now ? st.now : Date.now()
      const pending = items.filter((it) => it.state === 'pending' || it.state === 'sending')
      const waiting = items.filter((it) => it.state === 'suggested' || it.state === 'asked' || it.state === 'picking')
      const when = (it) => it.pickedAt || it.decidedAt || it.at
      const done = items.filter((it) => !pending.includes(it) && !waiting.includes(it)).sort((a, b) => when(b) - when(a)).slice(0, 30)
      return h('div', { 'data-lbt': '' },
        h('div', { 'data-lbt-top': '' },
          h('span', { 'data-lbt-title': '' }, '教学模式'),
          h('button', { 'data-main': st && st.on ? '' : undefined, disabled: !st || busy, onClick: toggle },
            !st ? '…' : st.on ? '开着（点一下关掉）' : '关着（点一下打开）')),
        h('div', { 'data-lbt-hint': '' },
          '开着时她每次 im_send 都先到这里，不等你，这一轮照常往下走。放行就照她写的发；写了建议就送给她，她自己选怎么发（你的、她重写的、她原来的、不发），两句都记进她的 表达对照.md。' +
          '放行和不发了的结果，等下一条消息送进她会话时带给她。不经过这里的：戳一戳、发到杀戮尖塔的、表情包和图、QQ 空间、我的世界里 mc 程序自己说的话（act.say 之类）、转到你私聊的卡片。'),
        err ? h('div', { 'data-lbt-err': '' }, err) : null,
        st && st.lastError ? h('div', { 'data-lbt-err': '' }, '桥那边' + (st.lastErrorAt ? '（' + clock(st.lastErrorAt) + '）' : '') + '：' + st.lastError) : null,
        h('div', { 'data-lbt-h': '' }, '等你审（' + pending.length + '）'),
        pending.length ? pending.map((it) => h(Pending, { key: it.id, it, now, reload: load, owner: ownerName(st) })) : h('div', { 'data-lbt-empty': '' }, st ? '没有' : '读取中…'),
        waiting.length ? h('div', { 'data-lbt-h': '' }, '等她选（' + waiting.length + '）') : null,
        waiting.map((it) => h(Waiting, { key: it.id, it, now, reload: load })),
        done.length ? h('div', { 'data-lbt-h': '' }, '最近') : null,
        done.map((it) => h(Done, { key: it.id, it, now })))
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const style = document.createElement('style')
        style.setAttribute('data-plugin-css', 'fish-bridge')
        style.textContent = CSS
        document.head.appendChild(style)
        ctx.effect(() => () => style.remove(), 'fish-bridge: 样式')

        const slots = (typeof ctx.get === 'function' ? ctx.get('slots') : undefined) || ctx.slots
        if (!slots) return
        try {
          let viewOff = null
          let viewSlotReady = false
          let lastMine = false
          const dropView = () => {
            if (!viewOff) return
            try { viewOff() } catch { /* 已经撤过了 */ }
            viewOff = null
          }
          const ensureView = () => {
            if (viewOff || !viewSlotReady) return
            try {
              viewOff = slots.register({ name: 'conversation.view', id: 'fish-bridge-teach', order: 45, label: '审批' }, () => h(TeachTab))
            } catch { viewOff = null }
          }
          slots.inject('conversation.view', () => {
            viewSlotReady = true
            if (lastMine) ensureView()
            return () => { viewSlotReady = false; dropView() }
          })
          const cache = new Map() // sessionId → { mine, at }
          const ScopeProbe = ({ sessionId }) => {
            const [nonce, setNonce] = useState(0)
            useEffect(() => {
              const t = setInterval(() => setNonce((n) => n + 1), 30_000)
              return () => clearInterval(t)
            }, [])
            useEffect(() => {
              const sid = String(sessionId || '')
              // 拿不到 sessionId（槽位没给 / 宿主改了）时不带 session 问：桥答得上来（功能开着）就挂，别把标签弄没了
              const hit = cache.get(sid)
              if (hit) { lastMine = hit.mine; if (hit.mine) ensureView(); else dropView() }
              if (hit && Date.now() - hit.at < 10 * 60_000) return () => {}
              // 没问过的会话：先收起来再问（宁可晚一帧出现，也别在别的会话上闪）。
              // 问过的照旧挂着，在后台再问一次，明确说不是她的会话才撤：免得把开着的标签打回「对话」、清掉没写完的建议
              if (!hit) dropView()
              let live = true
              const settle = (mine) => {
                if (!live) return
                lastMine = mine
                cache.set(sid, { mine, at: Date.now() })
                if (mine) ensureView(); else dropView()
              }
              jget(sid ? '/state?session=' + encodeURIComponent(sid) : '/state').then(
                // 只有桥正经答了（ok: true）而且没说「不是她的会话」才挂。答的不是桥的 JSON（宿主把没挂的路径交给了页面）
                // 也不挂：教学模式这个功能关着时桥根本不挂接口
                (r) => settle(!!r && typeof r === 'object' && r.ok === true && r.mine !== false),
                // 404：桥没挂接口（功能关着、或者桥没装上），不挂。别的错（没登录、不是主人、宿主的鉴权拿不到、桥没起来）：
                // 挂上，让主人在标签里看到为什么
                (e) => settle(!(e && e.status === 404)))
              return () => { live = false }
            }, [sessionId, nonce])
            useEffect(() => () => { dropView() }, [])
            return h('span', { 'data-lbt-probe': '', style: { display: 'none' } })
          }
          slots.inject('conversation.input.left', () => slots.register({
            name: 'conversation.input.left',
            id: 'fish-bridge-teach-scope',
            order: 6,
          }, (props) => h(ScopeProbe, props || {})))
        } catch { /* 没有这些槽位就算了 */ }
      },
    }
  },
})
