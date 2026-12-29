window.__ModuleLoader__.load({
  id: '@mochi-fish/fish-telegram',
  factory: require => {
    const { createElement: h, useEffect, useRef, useState } = require('react')
    const api = '/api/fish-telegram/'
    const labels = {
      unpaired: '未配对', pairing: '等待验证', connecting: '连接中', listening: '正在收信',
      'waiting-for-session': '等待会话', 'bridge-missing': '未连接桥', 'wrong-bot': '账号不匹配',
      'poll-stopped': '收信中断', reconnecting: '正在重连', paused: '已暂停', error: '连接异常',
    }
    const iconPaths = {
      image: 'M5 3h14a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2ZM3 16l5-5 5 5 3-3 5 5M16 7a1.5 1.5 0 100 3 1.5 1.5 0 100-3Z',
      people: 'M9 4a3.8 3.8 0 100 7.6A3.8 3.8 0 009 4ZM2.5 20v-1.3A4.7 4.7 0 017.2 14h3.6a4.7 4.7 0 014.7 4.7V20M16 4.5a3.6 3.6 0 010 6.7m1 3.2a4.8 4.8 0 014.5 4.8v.8',
      bot: 'M6 6.5h12a3 3 0 013 3v7a3 3 0 01-3 3H6a3 3 0 01-3-3v-7a3 3 0 013-3ZM12 3v3M8 11v2m8-2v2M10 16h4',
      refresh: 'M20 5v5h-5M4 19v-5h5M19.7 10A8 8 0 005.3 7M4.3 14a8 8 0 0014.4 3',
      pause: 'M8 5v14M16 5v14',
      play: 'M6 4l13 8-13 8Z',
      external: 'M14 4h6v6M20 4L9 15M10 5H5a2 2 0 00-2 2v12a2 2 0 002 2h12a2 2 0 002-2v-5',
      send: 'M2 10 22 3l-4 18-7-6-3 3-1-5 10-6-8 7',
      add: 'M12 5v14M5 12h14',
    }
    function icon(id, size = 17) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('path', { d: iconPaths[id] }))
    }
    function Flight() {
      return h('svg', { viewBox: '0 0 268 143', className: 'mt-flight', 'aria-hidden': true },
        h('path', { d: 'M0 112 Q72 130 100 95 C126 65 64 66 88 101 C100 119 146 99 177 65', stroke: 'var(--accent)', strokeWidth: 1.7, strokeDasharray: '4 6', fill: 'none', strokeLinecap: 'round', opacity: .5 }),
        h('circle', { cx: 184, cy: 70, r: 61, fill: '#6cc8ff', opacity: .13 }),
        h('circle', { cx: 184, cy: 70, r: 48, fill: '#58bdff', opacity: .17 }),
        h('path', { d: 'M133 62 230 27 208 110 172 81 161 94 156 72Z', fill: '#1e94db' }),
        h('path', { d: 'M156 72 230 27 172 81 161 94Z', fill: '#0d71b4' }),
        h('path', { d: 'M133 62 230 27 156 72Z', fill: '#fff' }),
        h('path', { d: 'M161 94 168 76 230 27 172 81Z', fill: '#8bdaff' }),
        h('path', { d: 'M168 76 230 27 208 110Z', fill: '#35aafa' }),
        h('path', { d: 'M128 29v10m-5-5h10m105 54v7m-3.5-3.5h7', stroke: 'var(--accent)', opacity: .55, strokeWidth: 2, strokeLinecap: 'round' }))
    }

    async function request(action, body) {
      const response = await fetch(api + action, {
        credentials: 'same-origin', cache: 'no-store',
        ...(body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      })
      if (!response.headers.get('content-type')?.includes('application/json')) {
        throw new Error('未连接 Telegram 设置服务。请确认插件已启用，并重新加载 DSH。')
      }
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || '请在本机用 DSH 主人账号登录。')
      return data
    }

    const link = (label, href, className) => h('a', { href, className, target: '_blank', rel: 'noreferrer' }, label, className && icon('external', 15))
    function waitingText(phase, code) {
      if (phase === 'bridge-missing') return '没接上桥。请确认 @mochi-fish/fish-bridge 是 0.2.12 或更新（0.3.0 起装上就自动加载），单会话路由开着，再点重连。'
      if (phase === 'waiting-for-session') return '还没找到主会话。请确认装了 dsh-fish，并打开过它的主会话。dsh-fish 的数据目录搬过家的，把 fish-bridge 升到 0.3.0 或更新，还不行就在它的配置里写 fishHome。找到后会自动接收。'
      if (phase === 'wrong-bot') return '当前机器人和配对记录不一致。请解除后重新配对。'
      if (phase === 'reconnecting') return '暂时连不上 Telegram，正在自动重连。'
      if (code === 409) return '其他程序或 webhook 正在收信。请停止另一端，再点重连。'
      if (code === 401 || code === 404) return 'Token 已失效。请解除配对后，用 BotFather 的新 Token 再次连接。'
    }
    const css = `
.mf-tg {
  --ink:var(--dsw-alias-label-primary,var(--dsh-text,#192d42));
  --muted:var(--dsw-alias-label-secondary,var(--dsh-text-dim,#55697d));
  --line:var(--dsw-alias-border-l2,var(--dsh-border,#dce5ec));
  --sheet:var(--dsw-alias-bg-layer-1,var(--dsh-surface,#fff));
  --accent:#0877c7;--mint:#087e60;--warn:#b13d32;
  color:var(--ink);container:telegram / inline-size;max-width:760px;margin:0 auto;
  padding:6px 2px 36px;font-size:14px;line-height:1.55;overflow-wrap:anywhere;text-align:left;
}
@media(prefers-color-scheme:dark){.mf-tg{--ink:var(--dsw-alias-label-primary,#e9f0fa);--muted:var(--dsw-alias-label-secondary,#a7b6c5);--line:var(--dsw-alias-border-l2,#334353);--sheet:var(--dsw-alias-bg-layer-1,#192532);--accent:#6ac4ff;--mint:#59daba;--warn:#ff9385}}
:is(.dark,[data-theme="dark"]) .mf-tg{--accent:#6ac4ff;--mint:#59daba;--warn:#ff9385}
:is(.light,[data-theme="light"]) .mf-tg{--accent:#0877c7;--mint:#087e60;--warn:#b13d32}
.mf-tg *{box-sizing:border-box}
.mf-tg :is(h2,h3,p,ul){margin:0;padding:0}
.mf-tg h2{font-weight:650;letter-spacing:-.6px;font-size:24px;line-height:1.25}
.mf-tg h3{font-weight:600;font-size:15px;line-height:1.4;display:flex;align-items:center;gap:8px;margin-bottom:10px}
.mf-tg h3 svg{color:var(--accent)}
.mf-tg p,.mf-tg small{color:var(--muted);font-size:13px}
.mf-tg a:not(.mt-button){color:var(--accent);text-underline-offset:3px;text-decoration:underline}
.mf-tg button,.mf-tg .mt-button,.mf-tg input{font:inherit;color:var(--ink);outline-offset:3px}
.mf-tg :focus-visible{outline:2px solid var(--accent);outline-offset:3px}
.mf-tg button,.mf-tg .mt-button{
  font-size:13px;font-weight:550;line-height:1.4;padding:8px 13px;min-height:35px;cursor:pointer;display:inline-flex;
  align-items:center;justify-content:center;border:1px solid var(--line);gap:6px;border-radius:9px;
  background:var(--sheet);text-decoration:none;white-space:nowrap;flex-shrink:0;transition:background-color .15s,border-color .15s;
}
.mf-tg button:not(:disabled):hover,.mf-tg .mt-button:hover{border-color:var(--accent);background:color-mix(in srgb,var(--accent) 7%,var(--sheet))}
.mf-tg .mt-primary,.mf-tg .mt-button.mt-primary{background:#0874c4;border-color:#0874c4;color:white}
.mf-tg .mt-primary:not(:disabled):hover,.mf-tg .mt-button.mt-primary:hover{background:#065fa2}
.mf-tg .mt-quiet{color:var(--muted);border-color:transparent;background:transparent;padding:6px}
.mf-tg .mt-quiet:hover{color:var(--accent)}
.mf-tg .mt-danger{color:var(--warn)}
.mf-tg button:disabled{opacity:.52;cursor:default}
.mf-tg input{border:1px solid var(--line);background:var(--sheet);border-radius:9px;padding:9px 12px;flex:1 1 180px;min-width:0;line-height:1.45;min-height:38px}
.mf-tg input::placeholder{color:var(--muted);opacity:.85}
.mf-tg .mt-form{display:flex;gap:8px;align-items:stretch;margin-top:14px;flex-wrap:wrap}
.mf-tg .mt-cover{
  background:linear-gradient(113deg,color-mix(in srgb,var(--accent) 4%,var(--sheet)),color-mix(in srgb,#47aef2 14%,var(--sheet)));
  position:relative;overflow:hidden;isolation:isolate;border-radius:18px;border:1px solid color-mix(in srgb,var(--accent) 15%,var(--sheet));
}
.mf-tg .mt-brand{position:relative;padding:23px 22px 21px;min-height:140px;display:flex;flex-direction:column;align-items:start;justify-content:center;gap:9px;}
.mf-tg .mt-brand>p{max-width:76%;line-height:1.55}
.mf-tg .mt-flight{position:absolute;right:0;top:1px;height:143px;width:min(41%,300px);pointer-events:none;z-index:-1}
.mf-tg .mt-line,.mf-tg .mt-actions{display:flex;align-items:center;flex-wrap:wrap;gap:9px}
.mf-tg .mt-actions{margin-top:14px}
.mf-tg .mt-tag{font-size:12px;font-weight:550;padding:3px 9px;border-radius:100px;display:inline-flex;gap:6px;align-items:center;color:var(--accent);background:color-mix(in srgb,var(--accent) 9%,var(--sheet))}
.mf-tg .mt-tag:before{content:'';width:6px;height:6px;background:currentColor;border-radius:100%}
.mf-tg .mt-live{color:var(--mint);background:color-mix(in srgb,var(--mint) 10%,var(--sheet))}
.mf-tg .mt-counts{display:grid;grid-template-columns:repeat(3,1fr);padding:14px 0;border-top:1px solid color-mix(in srgb,var(--accent) 12%,var(--sheet));background:color-mix(in srgb,var(--sheet) 72%,transparent)}
.mf-tg .mt-counts>div{display:flex;flex-wrap:wrap;gap:2px 10px;align-items:baseline;justify-content:center}
.mf-tg .mt-counts>div+div{border-left:1px solid var(--line)}
.mf-tg .mt-counts strong{font-size:19px;font-weight:600;font-variant-numeric:tabular-nums}
.mf-tg .mt-counts small{font-size:12px}
.mf-tg .mt-panel{padding:19px 20px;border-radius:15px;border:1px solid var(--line);margin-top:15px;background:var(--sheet)}
.mf-tg .mt-row,.mf-tg .mt-between{display:flex;align-items:center;gap:16px;justify-content:space-between}
.mf-tg .mt-row{padding:13px 0}
.mf-tg .mt-row+.mt-row{border-top:1px solid var(--line)}
.mf-tg .mt-row:last-child{padding-bottom:0}
.mf-tg .mt-row p,.mf-tg .mt-step p{margin-top:3px}
.mf-tg .mt-label{font-weight:550;display:block;line-height:1.5}
.mf-tg .mt-switch{border:0;padding:0;width:37px;height:22px;min-height:22px;border-radius:22px;background:color-mix(in srgb,var(--muted) 48%,var(--sheet));display:flex;align-items:center;justify-content:start}
.mf-tg .mt-switch:before{content:'';height:16px;width:16px;background:white;border-radius:12px;margin:3px;box-shadow:0 1px 3px #0002;transition:transform .15s}
.mf-tg .mt-switch[aria-checked=true],.mf-tg .mt-switch[aria-checked=true]:not(:disabled):hover{background:#0880d0}
.mf-tg .mt-switch[aria-checked=false]:not(:disabled):hover{background:var(--muted)}
.mf-tg .mt-switch[aria-checked=true]:before{transform:translateX(15px)}
.mf-tg .mt-help{margin-top:12px;font-size:12.5px}
.mf-tg .mt-foot{padding:14px 4px 0;flex-wrap:wrap;gap:6px}
.mf-tg .mt-notice{margin-top:12px;padding:11px 14px;border-radius:10px;font-size:13px;line-height:1.6;background:color-mix(in srgb,var(--accent) 8%,var(--sheet))}
.mf-tg .mt-error{color:var(--warn);background:color-mix(in srgb,var(--warn) 8%,var(--sheet))}
.mf-tg .mt-steps{display:flex;align-items:stretch;flex-direction:column;gap:20px}
.mf-tg .mt-step{display:grid;grid-template-columns:25px 1fr;gap:11px}
.mf-tg .mt-step>span{display:grid;place-items:center;width:24px;height:24px;vertical-align:middle;border-radius:50%;background:color-mix(in srgb,var(--accent) 10%,var(--sheet));color:var(--accent);font-weight:bold;font-size:12px}
.mf-tg .mt-step>div{min-width:0}
.mf-tg .mt-sub{font-size:12px;letter-spacing:.02em}
.mf-tg .mt-scene{padding:1px 0;font-size:12px;font-variant-numeric:tabular-nums}
.mf-tg .mt-group{display:flex;align-items:center;gap:11px;min-width:0}
.mf-tg .mt-group>svg{color:var(--accent);flex-shrink:0}
.mf-tg .mt-room{display:inline-block;font-weight:500;border-radius:6px;margin-left:7px;padding:2px 6px;background:color-mix(in srgb,var(--accent) 8%,var(--sheet));color:var(--accent);font-size:11px}
.mf-tg .mt-confirm{flex-wrap:wrap;border-top:1px solid var(--line)}
.mf-tg .mt-confirm .mt-actions{margin-top:0}
@container telegram (max-width:480px){
  .mf-tg .mt-brand{padding:18px 16px;min-height:126px}
  .mf-tg .mt-brand>p{max-width:86%}
  .mf-tg .mt-flight{width:30%;height:104px;top:10px;right:-10px}
  .mf-tg .mt-panel{padding:15px}
  .mf-tg .mt-form input{flex-basis:100%}
  .mf-tg .mt-form button:not(.mt-quiet){flex-grow:1}
  .mf-tg .mt-counts>div{flex-direction:column;align-items:center}
  .mf-tg h2{font-size:21px}
  .mf-tg .mt-row{gap:11px}
}
@container telegram (max-width:340px){
  .mf-tg .mt-flight{display:none}
  .mf-tg .mt-brand>p{max-width:none}
  .mf-tg .mt-step{grid-template-columns:1fr;gap:6px}
  .mf-tg .mt-step>span{display:none}
}
@media(prefers-reduced-motion:reduce){.mf-tg button,.mf-tg .mt-switch:before{transition:none}}
`

    function Panel() {
      const [data, setData] = useState(null)
      const [busy, setBusy] = useState('')
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const [confirm, setConfirm] = useState(null)
      const [target, setTarget] = useState('')
      const [guestId, setGuestId] = useState('')
      const counter = useRef(0)
      const token = useRef(null)
      const pending = !!data?.pairing
      const refresh = async () => {
        const id = ++counter.current
        try {
          const state = await request('state')
          if (counter.current === id) { setData(state); setNotice('') }
        } catch (err) {
          if (counter.current === id) setNotice(err.message)
        }
      }
      useEffect(() => {
        if (busy) return
        if (!data) refresh()
        const timer = setInterval(() => { if (!document.hidden) refresh() }, pending ? 1600 : 10000)
        return () => { clearInterval(timer); counter.current++ }
      }, [busy, pending])
      async function change(action, args = {}) {
        if (busy) return
        counter.current++
        setBusy(action)
        setError('')
        try {
          const next = await request(action, args)
          setData(next)
          setNotice('')
          setConfirm(null)
          if (action === 'add') setTarget('')
          if (action === 'addGuest') setGuestId('')
        } catch (err) { setError(err.message) }
        finally { setBusy('') }
      }
      const button = (label, onClick, style, symbol) => h('button', {
        type: 'button', disabled: !!busy, className: style, onClick,
      }, symbol && icon(symbol, 15), label)
      const row = (key, title, detail) => h('div', { className: 'mt-row' },
        h('div', null, h('span', { className: 'mt-label' }, title), h('p', null, detail)),
        h('button', {
          role: 'switch', className: 'mt-switch', type: 'button', disabled: !!busy,
          'aria-label': title, 'aria-checked': !!data[key],
          onClick: () => change('options', { key, value: !data[key] }),
        }))
      const submit = (name, label, disabled, symbol) => h('button', {
        type: 'submit', className: 'mt-primary', disabled: !!busy || disabled,
      }, symbol && icon(symbol, 15), busy === name ? '处理中…' : label)
      const step = (n, title, ...children) => h('div', { className: 'mt-step' },
        h('span', null, n), h('div', null, h('strong', { className: 'mt-label' }, title), ...children))

      function setup() {
        if (pending) {
          const mins = Math.max(0, Math.ceil((data.pairing.until - Date.now()) / 60000))
          return h('section', { className: 'mt-panel' },
            h('h3', null, icon('send'), '验证你的 Telegram 账号'),
            h('p', null, '用你自己的账号打开 @' + data.pairing.username + ' 的私聊，点击「开始 / Start」。完成后这里会自动更新。'),
            h('div', { className: 'mt-actions' },
              link('打开 Telegram', data.pairing.link, 'mt-button mt-primary'),
              button('取消配对', () => change('cancel'), 'mt-quiet')),
            h('p', { className: 'mt-help' }, '这条链接仅供你本人打开，请勿转发。' + (mins ? '约 ' + mins + ' 分钟后失效。' : '链接即将失效。')))
        }
        return h('section', { className: 'mt-panel mt-steps' },
          step(1, '准备一个专用机器人',
            h('p', null, '在 Telegram 找到 ', link('@BotFather', 'https://t.me/BotFather'), '，发送 /newbot。为她创建一个没有被其他程序使用的机器人。')),
          step(2, '连接机器人',
            h('p', null, '填入 BotFather 给的 Token。配对会读取这个机器人的待收消息。'),
            h('form', {
              className: 'mt-form', onSubmit: event => {
                event.preventDefault()
                const value = token.current.value.trim()
                token.current.value = ''
                change('pair', { token: value })
              },
            },
            h('input', { ref: token, type: 'password', required: true, placeholder: 'Bot Token', 'aria-label': 'Bot Token', autoComplete: 'off', spellCheck: false }),
            submit('pair', '验证并连接', false, 'send')),
            h('p', { className: 'mt-help' }, 'Token 保存在运行 DSH 的电脑上。不会写入对话。')),
          step(3, '在私聊按下「开始」',
            h('p', null, '验证通过后会出现一次性链接。只有打开链接的账号能以主人身份私聊。群聊需另外添加。')))
      }
      function allowlist(privateChat) {
        const items = privateChat ? data.guests.map(id => ({ id })) : data.groups
        const value = privateChat ? guestId : target
        const add = privateChat ? 'addGuest' : 'add'
        const label = privateChat ? '添加访客' : '添加群聊'
        return h('section', { className: 'mt-panel' },
          h('h3', null, icon('people'), privateChat ? '私聊白名单' : '群聊白名单'),
          h('p', null, privateChat
            ? '填写对方的数字用户 ID。访客直接私聊机器人即可，无需配对。消息进入同一会话，访客没有主人权限，图片和贴纸只显示说明。'
            : '先把机器人加入群聊。只在有人 @ 她或回复她时送入主会话，同一话题里的回复留在原话题。'),
          h('form', { className: 'mt-form', onSubmit: event => {
            event.preventDefault()
            change(add, { target: value.trim() })
          } },
          h('input', {
            value, placeholder: privateChat ? 'Telegram 数字用户 ID' : 't.me 链接、@群名或群 ID', required: true, 'aria-label': label,
            inputMode: privateChat ? 'numeric' : 'text', autoComplete: 'off', spellCheck: false,
            onChange: event => (privateChat ? setGuestId : setTarget)(event.target.value),
          }), submit(add, label, !value.trim(), 'add')),
          privateChat && data.status?.guests === false && h('p', { className: 'mt-help', role: 'alert' }, '现在的 fish-bridge 太旧，访客的私聊收不进来。请把 @mochi-fish/fish-bridge 升到 0.2.12 或更新。'),
          !items.length && h('p', { className: 'mt-help' }, privateChat ? '目前只接收已配对账号的私聊。' : '还没有添加群聊。'),
          items.map(g => h('div', { key: g.id, className: 'mt-row' + (confirm === g.id ? ' mt-confirm' : '') },
            h('div', { className: 'mt-group' }, icon('people', 18), h('div', null,
              h('strong', { className: 'mt-label' }, privateChat ? '访客 · ' + g.id : g.title || 'Telegram 群', g.forum && h('span', { className: 'mt-room' }, '话题群')),
              (confirm === g.id || !privateChat) && h('p', { className: 'mt-scene' }, confirm === g.id
                ? privateChat ? '停止接收这位访客的私聊。' : '停止接收这个群的消息，机器人仍留在群里。'
                : g.id))),
            confirm === g.id ? h('div', { className: 'mt-actions' },
              button('取消', () => setConfirm(null), 'mt-quiet'),
              button('确认移除', () => privateChat ? change('removeGuest', { target: String(g.id) }) : change('remove', { target: g.id }), 'mt-danger'))
              : button('移除', () => setConfirm(g.id), 'mt-quiet'))))
      }
      const state = data?.status || {}
      const online = state.phase === 'listening'
      const ready = data?.paired && data.paused !== undefined
      // 桥缺了什么另有一条，写得更细，这里就不再说一遍
      const warning = error || notice || data?.error || (!(data?.bridge && state.phase === 'bridge-missing') && waitingText(state.phase, state.code))
      const avatar = data?.username || data?.pairing?.username
      return h('div', { className: 'mf-tg', 'aria-busy': !!busy },
        h('style', null, css),
        h('div', { className: 'mt-cover' },
          h('div', { className: 'mt-brand' }, h(Flight),
            h('div', { className: 'mt-line' }, h('h2', null, 'Telegram'),
              h('span', { role: 'status', className: 'mt-tag' + (online ? ' mt-live' : '') }, labels[state.phase] || (notice ? '未连接' : '读取中'))),
            h('p', null, avatar ? '@' + avatar : data?.paired ? '已配对的机器人' : '让她在 Telegram 接着聊，和桌面共用同一段记忆。'),
            ready && h('div', { className: 'mt-line' },
              button(data.paused ? '恢复连接' : '暂停连接', () => change('options', { key: 'paused', value: !data.paused }),
                data.paused ? 'mt-primary' : '', data.paused ? 'play' : 'pause'),
              !data.paused && button('重连', () => change('reconnect'), 'mt-quiet', 'refresh'))),
          ready && !data.paused && h('div', { className: 'mt-counts', 'aria-label': '本次连接' },
            [['收到消息', state.received], ['随信看图', state.withPicture], ['发出消息', state.sent]].map(([label, value]) =>
              h('div', { key: label }, h('strong', null, value || 0), h('small', null, label))))),
        warning && h('div', { role: 'alert', className: 'mt-notice' + (error || notice || data?.error ? ' mt-error' : '') },
          warning, notice && button('刷新', refresh, 'mt-quiet', 'refresh')),
        data?.bridge && h('div', { role: 'alert', className: 'mt-notice' }, data.bridge.text,
          data.bridge.command && h('div', null, h('code', null, data.bridge.command))),
        data && !data.paired && setup(),
        ready && h('section', { className: 'mt-panel' },
          h('h3', null, icon('image'), '照片与贴纸'),
          h('p', null, '开启后，图片会随消息交给当前模型，DSH 可能长期保存附件。'),
          row('images', '私聊直接看图', '只对你配对的私聊生效。支持照片、图片文件和贴纸。'),
          row('groupImages', '白名单群直接看图', '包括随消息引用的画面。未被点名的群消息不会触发下载。'),
          h('p', { className: 'mt-help' }, '动态贴纸尽量展示四帧。无法解码时会标明只有缩略图或没有画面。')),
        ready && allowlist(true),
        ready && allowlist(false),
        ready && h('section', { className: 'mt-panel' },
          h('h3', null, icon('bot'), '机器人权限'),
          row('operations', '启用完整 Bot API', '她自己醒来或与你单独交谈时，可按机器人已有权限管理群、编辑消息、收发文件。群里可表态、显示输入状态，或按你的要求删掉你刚发的这条消息。'),
          h('p', { className: 'mt-help' }, '普通文字和表情可跨渠道发送。机器人能发往哪些聊天由 Telegram 决定。切换此项会重新连接。')),
        data?.paired && h('div', { className: 'mt-between mt-foot' },
          h('p', { className: 'mt-sub' }, data.paused ? '暂停期间不收发 Telegram 消息。' : '统计从本次连接开始，重连后重置。'),
          button('解除配对', () => setConfirm('forget'), 'mt-quiet mt-danger')),
        confirm === 'forget' && data?.paired && h('div', { className: 'mt-notice', role: 'alert' },
          '解除后会清除本机 Token、白名单和贴纸索引。聊天记录、已存附件与交换文件保留，Telegram 里的机器人不受影响。',
          h('div', { className: 'mt-actions' },
            button('取消', () => setConfirm(null)),
            button('确认解除配对', () => change('forget', { confirm: true }), 'mt-danger'))))
    }
    return {
      inject: ['slots'],
      apply(ctx) {
        const slots = ctx.get('slots')
        slots.inject('settings.section', () => slots.register({
          name: 'settings.section', id: 'fish-telegram', label: 'Telegram', order: 26,
        }, Panel))
        slots.inject('plugins.bundle.config', () => slots.register({
          name: 'plugins.bundle.config', key: '@mochi-fish/fish-telegram',
        }, Panel))
      },
    }
  },
})
