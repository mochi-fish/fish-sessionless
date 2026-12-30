// 侧栏「大肥鱼」控制台里的「Telegram」一页：配对、白名单、看图和权限的开关。
window.__ModuleLoader__.load({
  id: '@mochi-fish/fish-telegram',
  factory: require => {
// ---- 控制台外壳，从 console/console.js 抄来，别在这里改 ----
// 侧栏里的「大肥鱼」控制台：几个插件共用这一份，装了哪几个，都只有一个入口、一个页面。
// 这个文件是原件。各插件的网页脚本里有一份抄好的（两行记号之间），别直接改那份：
// 改这里，把 REV 加一，再跑 node tools/console-sync.mjs。怎么把新插件接进来，看同一个目录里的 README.md。
//
// 每个插件都登记同一个侧栏入口和同一个主页面，只是 priority 不同：DSH 只画数字最小的那个，它卸掉了，下一个自己顶上。
// 外壳越新数字越小，所以几个插件带的版本不一样时，画出来的总是最新的那份。
// 各插件自己的页面登记在 globalThis 上的同一本册子里。册子里只有各插件自己的页面和读数，外壳的东西不放进去，新旧几份外壳都读得懂。
function fishConsole(React) {
  const REV = 1
  const ID = 'mochi-fish'
  const NAME = '大肥鱼'
  const { createElement: h, useEffect, useRef, useState } = React
  const hub = globalThis[Symbol.for('mochi-fish.console')] ??= { sections: new Map(), listeners: new Set(), at: undefined }
  const tell = () => { for (const f of [...hub.listeners]) f() }
  const listen = f => { hub.listeners.add(f); return () => hub.listeners.delete(f) }

  // ---------------------------------------------------------------- 走到哪一页
  const SAVED = 'mochi-fish.console.at'
  const list = () => [...hub.sections.values()].sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1))
  /** 现在该画哪一页：记着的那页的插件卸掉了，就回总览。只装了一个插件时没有总览，直接是它 */
  function where() {
    if (!hub.at) try { hub.at = JSON.parse(localStorage.getItem(SAVED)) } catch { /* 存不了就每次从总览开始 */ }
    const section = hub.sections.get(hub.at?.section) ?? (hub.sections.size === 1 ? list()[0] : undefined)
    return { section, page: section && (section.pages.find(p => p.id === hub.at?.page) ?? section.pages[0]), query: hub.at?.query }
  }
  /** 去某个插件的某一页，不写就是总览。query 交给那一页自己看 */
  function go(section, page, query) {
    hub.at = { section, page, query }
    try { localStorage.setItem(SAVED, JSON.stringify({ section, page })) } catch { /* 同上 */ }
    tell()
  }

  // ---------------------------------------------------------------- 各插件的状态
  /**
   * 一份会自己刷新的数据：几个地方一起看，只读一次；没人看就不读，窗口藏起来也不读。
   * 做完一个操作用 set 交回新的，正在路上的那次旧读数就作废。
   */
  function feed(load) {
    let snap = { data: undefined, error: '' }
    let [seq, last, timer] = [0, 0, undefined]
    const subs = new Map()
    const page = globalThis.document
    const put = next => { snap = next; for (const f of [...subs.keys()]) f() }
    const set = data => { seq++; last = Date.now(); put({ data, error: '' }) }
    async function pull() {
      const mine = ++seq
      last = Date.now()
      try {
        const data = await load()
        if (mine === seq) put({ data, error: '' })
      } catch (err) { if (mine === seq) put({ ...snap, error: err.message }) }
    }
    function plan() {
      clearTimeout(timer)
      if (!subs.size || page?.hidden) return // 藏起来就停表，再露出来由下面的 visibilitychange 接着排
      timer = setTimeout(async () => { await pull(); plan() }, Math.max(0, last + Math.min(...subs.values()) - Date.now()))
    }
    return {
      get: () => snap, set, pull,
      subscribe(f, every = 60_000) {
        if (!subs.size) page?.addEventListener('visibilitychange', plan)
        subs.set(f, every); plan()
        return () => { subs.delete(f); if (!subs.size) page?.removeEventListener('visibilitychange', plan); plan() }
      },
    }
  }
  /** 在页面里看一份数据，every 是多久刷新一次 */
  function useFeed(source, every) {
    const [, kick] = useState(0)
    useEffect(() => source?.subscribe(() => kick(n => n + 1), every), [source, every])
    return source?.get() ?? { data: undefined, error: '' }
  }
  /** 一句话说清一个插件现在怎样。插件自己的 sum 算不出来，不能拖垮整个控制台 */
  function sumOf(section) {
    try { return section.sum?.(section.feed?.get() ?? { error: '' }) ?? {} } catch (err) { return { tone: 'bad', text: '读不出状态：' + err.message } }
  }
  /** 看着全部插件：有人进来、走了、状态变了，都重画 */
  function useAll(every) {
    const [n, kick] = useState(0)
    useEffect(() => {
      const again = () => kick(x => x + 1)
      return listen(again)
    }, [])
    const now = list()
    const who = now.map(s => s.id).join()
    useEffect(() => {
      const again = () => kick(x => x + 1)
      const offs = now.map(s => s.feed?.subscribe(again, Math.max(every, s.every ?? 0)))
      return () => { for (const off of offs) off?.() }
    }, [who, every, hub.sections, now.map(s => s.key).join()])
    return now
  }

  // ---------------------------------------------------------------- 控件：照 DSH 自己的尺寸和颜色画
  const ICONS = {
    fish: 'M3.500 12c1.700-4 4.800-6.300 8.300-6.300 2.900 0 5.100 1.500 6.500 3.900.9-1 1.800-1.700 2.900-2.100-.7 3-.7 6 0 9-1.100-.4-2-1.100-2.900-2.100-1.400 2.400-3.600 3.900-6.500 3.900C8.300 18.300 5.200 16 3.500 12ZM8.200 10.700v.1M12.800 9.200c1.200 1.700 1.200 3.900 0 5.600',
    home: 'M4 4h6.500v6.500H4zM13.500 4H20v6.500h-6.500zM4 13.500h6.500V20H4zM13.500 13.500H20V20h-6.500z',
    plug: 'M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4', chevron: 'M9 6l6 6-6 6', refresh: 'M20 5v5h-5M4 19v-5h5M19.700 10A8 8 0 0 0 5.300 7M4.300 14a8 8 0 0 0 14.400 3',
    external: 'M14 4h6v6M20 4 10.500 13.500M10 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-4', plus: 'M12 5v14M5 12h14', close: 'M6 6l12 12M18 6 6 18',
    good: 'M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0ZM8.500 12.200l2.400 2.400 4.600-5', warn: 'M12 8.500v4.500M12 16v.1M10.600 4.300 3.200 17.200A1.600 1.600 0 0 0 4.600 19.600h14.800a1.600 1.600 0 0 0 1.400-2.400L13.400 4.300a1.600 1.600 0 0 0-2.800 0Z',
  }
  const cls = (...names) => names.filter(Boolean).join(' ')
  /** 图标：给名字，或者直接给 24 格里的一条线 */
  const Icon = ({ name, size = 16, className }) => h('svg', {
    width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, className: cls('mfc-icon', className),
  }, h('path', { d: ICONS[name] ?? name }))
  /** kind：primary 主要的那个，line 普通，quiet 不起眼的，danger 收不回来的 */
  const Button = ({ kind = 'line', size, icon, busy, disabled, href, className, children, ...rest }) => h(href ? 'a' : 'button', {
    ...href ? { href, target: '_blank', rel: 'noreferrer' } : { type: 'button', disabled: disabled || busy }, ...rest,
    className: cls('mfc-btn', 'mfc-btn-' + kind, size === 'sm' && 'mfc-btn-sm', className),
  }, icon && h(Icon, { name: icon, size: 14 }), children)
  const Switch = ({ on, onChange, label, disabled }) => h('button', {
    type: 'button', role: 'switch', className: 'mfc-switch', 'aria-checked': Boolean(on), 'aria-label': label, disabled, 'data-dsh-adapt': 'off', onClick: () => onChange(!on),
  }, h('span'))
  /** tone：good 好着，warn 要留意，bad 坏了，live 正在播，不写就是灰的 */
  const Tag = ({ tone, children }) => h('span', { className: 'mfc-tag', 'data-tone': tone }, children)
  const Dot = ({ tone, children, ...rest }) => h('span', { ...rest, className: 'mfc-dot', 'data-tone': tone }, children)
  /** 一组：小标题在外面，卡片里一行一项 */
  const Group = ({ title, note, action, plain, children, ...rest }) => h('section', { ...rest, className: 'mfc-group' },
    (title || action) && h('div', { className: 'mfc-group-head' }, h('div', null, title && h('h2', null, title), note && h('p', null, note)), action),
    plain ? children : h('div', { className: 'mfc-card' }, children))
  /** 一行：左边说是什么，右边是控件。stack 的控件放到下面占满一行 */
  const Row = ({ title, note, stack, icon, children, ...rest }) => h('div', { ...rest, className: cls('mfc-row', stack && 'mfc-row-stack') },
    icon, (title || note) && h('div', { className: 'mfc-row-text' }, title && h('div', { className: 'mfc-row-title' }, title), note && h('div', { className: 'mfc-row-note' }, note)),
    children && h('div', { className: 'mfc-row-end' }, children))
  /** 一条要人看见的话 */
  const Notice = ({ tone, title, action, children, ...rest }) => h('div', { role: tone === 'bad' ? 'alert' : 'note', ...rest, className: 'mfc-notice', 'data-tone': tone },
    h(Icon, { name: tone === 'good' ? 'good' : 'warn' }), h('div', null, title && h('strong', null, title), children), action)
  const Empty = ({ children }) => h('p', { className: 'mfc-empty' }, children)

  // ---------------------------------------------------------------- 外壳
  /** 一个插件的页面坏了，只坏它自己那一块 */
  class Fence extends (React.Component ?? Object) {
    constructor(props) { super(props); this.state = { error: undefined } }
    static getDerivedStateFromError(error) { return { error } }
    componentDidUpdate(old) { if (old.of !== this.props.of && this.state.error) this.setState({ error: undefined }) }
    render() {
      const { error } = this.state
      return error ? h('div', { className: 'mfc-page' }, h(Notice, { tone: 'bad', title: '这一页画不出来。', action: h(Button, { size: 'sm', onClick: () => this.setState({ error: undefined }) }, '再试一次') }, String(error.message ?? error))) : this.props.children
    }
  }

  const Badge = ({ n }) => n > 0 && h('span', { className: 'mfc-badge' }, n)
  function Nav({ all, at }) {
    const row = (key, { on, icon, title, tail, child, onClick }) => h('button', {
      key, type: 'button', className: cls('mfc-nav-row', child && 'mfc-nav-child'), 'aria-current': on ? 'page' : undefined, onClick,
    }, icon, h('span', { className: 'mfc-nav-title' }, title), tail)
    const pages = s => s.pages.map(p => row(p.id, {
      child: true, on: at.page === p, title: p.title, onClick: () => go(s.id, p.id),
      tail: h(Badge, { n: sumOf(s).todo?.filter(t => t.page === p.id).length }),
    }))
    return h('nav', { className: 'mfc-nav', 'aria-label': NAME + '控制台' },
      h('div', { className: 'mfc-nav-head', 'data-window-drag': true }, '控制台'),
      h('div', { className: 'mfc-nav-list' },
        all.length !== 1 && row('', { on: !at.section, icon: h(Icon, { name: 'home' }), title: '总览', onClick: () => go() }),
        all.map(s => {
          const sum = sumOf(s)
          const [open, many, n] = [at.section === s, s.pages.length > 1, sum.todo?.length]
          return h('div', { key: s.id, className: 'mfc-nav-group', 'data-open': open || undefined },
            row(s.id, { on: open && !many, icon: h(Icon, { name: s.icon }), title: s.title, onClick: () => go(s.id, open ? at.page.id : undefined),
              tail: n ? h(Badge, { n }) : sum.tone === 'live' ? h(Dot, { tone: 'live', title: sum.text }) : many && h(Icon, { name: 'chevron', size: 14, className: 'mfc-chevron' }) }),
            open && many && h('div', { className: 'mfc-nav-children' }, pages(s)))
        })),
      // 窄的时候几页排成第二条，不塞在第一条中间
      at.section?.pages.length > 1 && h('div', { className: 'mfc-nav-list mfc-nav-sub' }, pages(at.section)))
  }

  /** 总览上的一张卡：名字、现在怎样、几样要紧的数、能直接点的按钮 */
  function Card({ section }) {
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const { tone, text, facts = [], acts = [] } = sumOf(section)
    const act = run => async () => {
      setBusy(true); setError('')
      try { await run() } catch (err) { setError(err.message) }
      setBusy(false)
    }
    return h('section', { className: 'mfc-card mfc-tile', 'aria-label': section.title },
      h('button', { type: 'button', className: 'mfc-tile-head', onClick: () => go(section.id) },
        h('span', { className: 'mfc-tile-icon' }, h(Icon, { name: section.icon, size: 18 })),
        h('span', { className: 'mfc-tile-name' }, h('strong', null, section.title), h(Dot, { tone }, text ?? (section.feed ? '正在读取…' : '装好了'))),
        h(Icon, { name: 'chevron', className: 'mfc-chevron' })),
      facts.length > 0 && h('dl', { className: 'mfc-facts' }, facts.map(([k, v]) => h('div', { key: k }, h('dt', null, k), h('dd', null, v)))),
      error && h('p', { role: 'alert', className: 'mfc-bad' }, error),
      acts.length > 0 && h('div', { className: 'mfc-tile-acts' }, acts.map(a => h(Button, { key: a.text, size: 'sm', kind: a.kind, icon: a.icon, busy, onClick: act(a.run) }, a.text))))
  }
  function Overview({ all }) {
    const todo = all.flatMap(s => (sumOf(s).todo ?? []).map((t, i) => ({ ...t, s, key: s.id + i })))
    return h('div', { className: 'mfc-page' },
      h('header', { className: 'mfc-page-head', 'data-window-drag': true }, h('div', null, h('h1', null, '总览'), h('p', null, '装了的插件都在这儿。点一张卡片进去看和改。'))),
      todo.length > 0 && h(Group, { title: '等你看一眼' }, todo.map(t => h('button', { key: t.key, type: 'button', className: 'mfc-row mfc-todo', onClick: () => go(t.s.id, t.page) },
        h(Icon, { name: t.s.icon, size: 18 }), h('span', { className: 'mfc-row-text' }, h('span', { className: 'mfc-row-title' }, t.text), h('span', { className: 'mfc-row-note' }, t.s.title)), h(Icon, { name: 'chevron', className: 'mfc-chevron' })))),
      h('div', { className: 'mfc-tiles' }, all.map(s => h(Card, { key: s.id, section: s }))))
  }

  function Console() {
    const all = useAll(5000)
    const at = where()
    const { section, page, query } = at
    const box = useRef(null)
    useEffect(() => { if (box.current) box.current.scrollTop = 0 }, [section?.id, page?.id])
    // 窄的时候左边那列变成上面一条：正看着的那一项要露出来
    const nav = useRef(null)
    useEffect(() => { for (const el of nav.current?.querySelectorAll('[aria-current]') ?? []) el.scrollIntoView?.({ block: 'nearest', inline: 'center' }) }, [section?.id, page?.id])
    const body = !section ? h(Overview, { all }) : h(Fence, { of: section.key + page.id },
      // 同一个插件的几页是同一个组件，换页时它记着的东西不丢
      page.bare ? h(section.view, { key: section.key, page: page.id, query, go }) : h('div', { className: cls('mfc-page', page.wide && 'mfc-page-wide') },
        page.heading !== '' && h('header', { className: 'mfc-page-head', 'data-window-drag': true }, h('div', null, h('h1', null, page.heading ?? page.title), page.lead && h('p', null, page.lead))),
        h(section.view, { key: section.key, page: page.id, query, go })))
    return h('div', { className: 'mfc', ref: nav }, h('div', { className: 'mfc-body' }, h(Nav, { all, at }), h('div', { className: cls('mfc-main', page?.bare && 'mfc-main-bare'), ref: box }, body)))
  }

  // 鱼画得扁，放大一点才和别的图标一样重；多出来的往外让，字还和别的行对齐
  const Glyph = ({ size = 16 }) => h('span', { style: { display: 'flex', margin: -1 } }, h(Icon, { name: 'fish', size: size + 2 }))
  /** 侧栏那一行末尾：有几件事等你，或者正在播 */
  function Trailing() {
    const sums = useAll(60_000).map(sumOf)
    const n = sums.reduce((all, s) => all + (s.todo?.length ?? 0), 0)
    return n ? h('span', { className: 'mfc-badge', title: `${n} 件事等你看一眼` }, n) : sums.some(s => s.tone === 'live') ? h(Dot, { tone: 'live', title: '直播中' }) : null
  }

  const CSS = `
.mfc,.mfc-badge,.mfc-dot,.mfc-pointer{
  --ink:var(--dsw-alias-label-primary,#16181d);--soft:var(--dsw-alias-label-secondary,#4d5360);--dim:var(--dsw-alias-label-tertiary,#7b8190);
  --line:var(--dsw-alias-border-l2,rgba(128,128,128,.2));--edge:var(--dsw-alias-border-l3,rgba(128,128,128,.24));--stroke:var(--dsw-alias-settings-card-stroke,var(--dsw-alias-border-l4,rgba(128,128,128,.3)));
  --card:var(--dsw-alias-settings-card-fill,var(--dsw-alias-bg-layer-2,transparent));--base:var(--dsw-alias-bg-base,transparent);--module:var(--dsw-alias-bg-module-platform,rgba(128,128,128,.1));
  --hover:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.12));--press:var(--dsw-alias-interactive-bg-active,rgba(128,128,128,.18));
  --fill:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary,#16181d));--fill-hover:var(--dsw-alias-button-primary-hover,var(--fill));--on-fill:var(--dsw-alias-label-primary-foreground,#fff);
  --blue:var(--dsw-alias-state-business-primary,#4176e6);--good:var(--dsw-alias-state-success-primary,#21a366);--warn:var(--dsw-alias-state-warn-primary,#c98500);--bad:var(--dsw-alias-state-error-primary,#d93a34);
  --r-sm:var(--dsw-radius-sm,8px);--r-md:var(--dsw-radius-md,10px);--r-lg:var(--dsw-radius-lg,14px);--r-xl:var(--dsw-radius-xl,16px);
}
.mfc{container:mfc / inline-size;width:100%;height:100%}
.mfc-body{display:grid;grid-template-columns:228px minmax(0,1fr);width:100%;height:100%;min-height:0;overflow:hidden;color:var(--ink);background:var(--base);font-size:14px;line-height:22px;text-align:start;overflow-wrap:anywhere}
.mfc *,.mfc-pointer *{box-sizing:border-box}
.mfc :is(h1,h2,h3,p,dl,dd,ul,ol){margin:0;padding:0}
.mfc :is(button,input,select,textarea){font:inherit;color:inherit}
.mfc-icon{flex:none;display:block}
.mfc :is(button,a,input,select,textarea,summary):focus-visible,.mfc-pointer :focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--blue));outline-offset:2px}
.mfc-nav{display:flex;flex-direction:column;min-width:0;min-height:0;border-inline-end:.5px solid var(--edge)}
.mfc-nav-head{flex:none;padding:14px 16px 10px;font-size:16px;line-height:24px;font-weight:500}
[data-platform=darwin] [data-sidebar-collapsed] .mfc-nav-head{padding-top:calc(14px + var(--dsh-frame-top-clearance,0px))}
.mfc-nav-list{flex:1;min-height:0;overflow-y:auto;padding:4px 10px 24px;display:flex;flex-direction:column;gap:2px}
.mfc-nav-group,.mfc-nav-children{display:flex;flex-direction:column;gap:2px}
.mfc-nav-children{padding-bottom:6px}
.mfc .mfc-nav-sub{display:none}
.mfc-nav-row{display:flex;align-items:center;gap:8px;width:100%;min-height:36px;padding:5px 8px;border:0;border-radius:var(--r-md);background:transparent;text-align:start;cursor:pointer}
.mfc .mfc-nav-row{font-size:14px;line-height:22px;color:var(--ink)}
.mfc .mfc-nav-child{min-height:32px;padding-inline-start:32px;font-size:13px;color:var(--soft)}
.mfc-nav-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mfc .mfc-nav-row[aria-current]{background:var(--hover);color:var(--ink)}
.mfc-chevron{color:var(--dim);transition:transform .15s}
.mfc-nav-group[data-open] .mfc-chevron{transform:rotate(90deg)}
.mfc-main{min-width:0;min-height:0;overflow:auto;scrollbar-gutter:stable}
.mfc-main-bare{overflow:hidden;scrollbar-gutter:auto}
.mfc-page{display:flex;flex-direction:column;gap:28px;min-height:100%;max-width:calc(820px + 2*clamp(24px,4vw,48px));margin:0 auto;padding:0 clamp(24px,4vw,48px) 48px}
.mfc-page-wide{max-width:calc(1080px + 2*clamp(24px,4vw,48px))}
.mfc-page-head{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap;padding-top:28px;margin-bottom:-4px}
.mfc-page>:first-child:not(.mfc-page-head){margin-top:28px}
.mfc-page-head h1{font-size:20px;line-height:28px;font-weight:500}
.mfc-page-head p{margin-top:4px;font-size:13px;line-height:20px;color:var(--dim)}
.mfc-group{display:flex;flex-direction:column;gap:10px;min-width:0}
.mfc-group-head{display:flex;align-items:flex-end;justify-content:space-between;gap:16px}
.mfc-group-head h2{font-size:13px;line-height:22px;font-weight:500}
.mfc-group-head p{font-size:12px;line-height:18px;color:var(--dim)}
.mfc-card{min-width:0;padding:0 16px;border:.5px solid var(--stroke);border-radius:var(--r-xl);background:var(--card)}
.mfc-row{display:flex;align-items:center;gap:16px;padding:16px 0;min-width:0}
.mfc-row+.mfc-row{border-top:.5px solid var(--line)}
.mfc-row-stack{flex-direction:column;align-items:stretch;gap:12px}
.mfc-row-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.mfc-row-stack>.mfc-row-text{flex:none}
.mfc-row-note{font-size:12px;line-height:18px;color:var(--dim)}
.mfc-row-end{flex:none;display:flex;align-items:center;justify-content:flex-end;gap:8px;max-width:100%}
.mfc-row-stack>.mfc-row-end{justify-content:flex-start;flex-wrap:wrap}
.mfc-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;flex:none;height:32px;padding:0 12px;border:.5px solid transparent;border-radius:var(--r-md);background:transparent;text-decoration:none;white-space:nowrap;cursor:pointer}
.mfc .mfc-btn,.mfc-pointer .mfc-btn{font-size:13px;line-height:20px;color:var(--ink)}
.mfc-btn-sm{height:28px;padding:0 10px;border-radius:var(--r-sm)}
.mfc .mfc-btn-sm{font-size:12px;line-height:18px}
.mfc-btn-line{border-color:var(--edge)}
.mfc-btn-primary,.mfc-pointer .mfc-btn-primary{background:var(--fill)}
.mfc .mfc-btn-primary,.mfc-pointer .mfc-btn-primary{color:var(--on-fill)}
.mfc .mfc-btn-quiet{color:var(--soft)}
.mfc-btn-danger{border-color:var(--edge)}
.mfc .mfc-btn-danger{color:var(--bad)}
.mfc-btn:disabled{opacity:.4;cursor:default}
.mfc-switch{position:relative;flex:none;width:36px;height:20px;padding:2px;border:0;border-radius:999px;corner-shape:round;background:var(--edge);cursor:pointer}
.mfc-switch>span{display:block;width:16px;height:16px;border-radius:50%;corner-shape:round;background:var(--dsw-alias-switch-thumb,#fff);transition:transform .12s ease}
.mfc-switch[aria-checked=true]{background:var(--fill)}
.mfc-switch[aria-checked=true]>span{transform:translateX(16px);background:var(--on-fill)}
.mfc-switch:disabled{opacity:.5;cursor:default}
.mfc-input,.mfc-select{height:32px;min-width:0;padding:0 10px;border:.5px solid var(--stroke);border-radius:var(--r-md);background:transparent;outline:none}
.mfc .mfc-input,.mfc .mfc-select{font-size:13px;line-height:20px}
.mfc-input::placeholder{color:var(--dim)}
.mfc-form{display:flex;gap:8px;width:100%}
.mfc-form>.mfc-input{flex:1}
.mfc-tag{display:inline-flex;align-items:center;flex:none;padding:1px 8px;border-radius:999px;corner-shape:round;font-size:11px;line-height:17px;font-weight:500;white-space:nowrap;background:var(--module);color:var(--soft)}
.mfc-tag[data-tone=good]{background:color-mix(in srgb,var(--good) 10%,transparent);color:var(--good)}
.mfc-tag[data-tone=warn]{background:color-mix(in srgb,var(--warn) 12%,transparent);color:var(--warn)}
.mfc-tag:is([data-tone=bad],[data-tone=live]){background:color-mix(in srgb,var(--bad) 10%,transparent);color:var(--bad)}
.mfc-dot{display:inline-flex;align-items:center;gap:6px;min-width:0;font-size:12px;line-height:18px;color:var(--dim)}
.mfc-dot::before{content:'';flex:none;width:6px;height:6px;border-radius:50%;corner-shape:round;background:var(--dsw-alias-state-idle-primary,#a5a9b2)}
.mfc-dot[data-tone=good]::before{background:var(--good)}
.mfc-dot[data-tone=warn]::before{background:var(--warn)}
.mfc-dot:is([data-tone=bad],[data-tone=live])::before{background:var(--bad)}
.mfc-badge{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;flex:none;min-width:16px;height:16px;padding:0 5px;border-radius:999px;corner-shape:round;background:var(--blue);color:#fff;font-size:10.5px;line-height:16px;font-variant-numeric:tabular-nums}
.mfc-notice{display:flex;align-items:flex-start;gap:10px;padding:12px 16px;border-radius:var(--r-lg);background:var(--module);font-size:13px;line-height:20px;white-space:pre-line}
.mfc-notice>.mfc-icon{margin-top:2px;color:var(--soft)}
.mfc-notice>div{flex:1;min-width:0}
.mfc-notice strong{display:block;font-weight:500}
.mfc-notice[data-tone=warn]{background:color-mix(in srgb,var(--warn) 10%,transparent)}
.mfc-notice[data-tone=warn]>.mfc-icon{color:var(--warn)}
.mfc-notice[data-tone=bad]{background:color-mix(in srgb,var(--bad) 8%,transparent)}
.mfc-notice[data-tone=bad]>.mfc-icon,.mfc-bad{color:var(--bad)}
.mfc-notice[data-tone=good]>.mfc-icon{color:var(--good)}
.mfc-notice code,.mfc-code{font-family:ui-monospace,Consolas,"SF Mono",monospace;font-size:12px}
.mfc .mfc-bad{font-size:12px;line-height:18px}
.mfc .mfc-empty{padding:28px 0;text-align:center;font-size:13px;color:var(--dim)}
.mfc-tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,340px),1fr));gap:12px}
.mfc-tile{display:flex;flex-direction:column;gap:12px;padding:0 16px 16px}
.mfc-tile-head{display:flex;align-items:center;gap:12px;width:calc(100% + 32px);margin:0 -16px -12px;padding:16px;border:0;border-radius:var(--r-xl);background:transparent;text-align:start;cursor:pointer}
.mfc-tile-icon{display:grid;place-items:center;flex:none;width:36px;height:36px;border-radius:var(--r-md);background:var(--module)}
.mfc-tile-name{flex:1;min-width:0;display:flex;flex-direction:column}
.mfc-tile-name strong{font-weight:500}
.mfc-facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(84px,1fr));gap:8px 16px}
.mfc-facts dt{font-size:12px;line-height:18px;color:var(--dim)}
.mfc-facts dd{font-size:14px;line-height:22px;font-variant-numeric:tabular-nums}
.mfc-tile-acts{display:flex;flex-wrap:wrap;gap:8px;margin-top:auto}
.mfc-todo{width:100%;border:0;background:transparent;text-align:start;cursor:pointer}
.mfc-todo>.mfc-icon:first-child{color:var(--soft)}
.mfc-pointer{display:flex;align-items:center;gap:16px;padding:12px 16px;border:.5px solid var(--stroke);border-radius:var(--r-xl);color:var(--ink);font-size:14px;line-height:22px}
.mfc-pointer>span{flex:1}
.mfc-steps{display:flex;flex-direction:column}
@media (hover:hover){
  .mfc-nav-row:hover,.mfc-tile-head:hover,.mfc-btn:not(:disabled,.mfc-btn-primary):hover{background:var(--hover)}
  .mfc-btn-danger:not(:disabled):hover{background:var(--dsw-alias-interactive-bg-hover-danger,var(--hover))}
  .mfc-btn-primary:not(:disabled):hover{background:var(--fill-hover)}
  .mfc-todo:hover .mfc-row-title{text-decoration:underline;text-underline-offset:3px;text-decoration-thickness:.5px}
}
@media (pointer:coarse){.mfc .mfc-input,.mfc .mfc-select{font-size:16px}.mfc-nav-row{min-height:44px}}
@media (prefers-reduced-motion:reduce){.mfc-switch>span,.mfc-chevron{transition:none}}
/* 窄的时候（手机、右边又开着一栏）：左边那列变成上面两条能横着滑的标签 */
@container mfc (max-width:719px){
  .mfc-body{grid-template:auto minmax(0,1fr) / minmax(0,1fr)}
  .mfc-nav{border-inline-end:0;border-bottom:.5px solid var(--edge)}
  .mfc-nav-head{display:none}
  .mfc-nav-list{flex-direction:row;overflow:auto hidden;padding:10px 16px;gap:4px;scrollbar-width:none}
  [data-platform=darwin] .mfc-nav-list:not(.mfc-nav-sub){padding-inline-start:max(16px,calc(var(--dsh-frame-leading-clearance,0px) + 8px))}
  .mfc-nav-group{display:contents}
  .mfc-nav-row{width:auto;flex:none;min-height:32px}
  .mfc-nav-group[data-open]>.mfc-nav-row{background:var(--hover)}
  .mfc-nav-row .mfc-chevron{display:none}
  .mfc-nav-children{display:none}
  .mfc .mfc-nav-sub{display:flex;padding-block:0 10px}
  .mfc .mfc-nav-child{padding-inline-start:8px;min-height:28px}
  .mfc-page{padding-inline:20px;gap:24px}
  .mfc-page-head{padding-top:20px}
}
`
  /** 样式只放一份。几个插件带的外壳不一样新时，留最新的那份 */
  function paint() {
    const { document } = globalThis
    if (!document?.head) return // 测试里没有网页
    const tag = document.head.querySelector('style[data-mochi-fish-console]')
    if (Number(tag?.dataset.mochiFishConsole) >= REV) return
    const next = document.createElement('style')
    next.dataset.mochiFishConsole = REV
    next.textContent = CSS
    tag ? tag.replaceWith(next) : document.head.append(next)
  }

  // ---------------------------------------------------------------- 接进来
  /** 同一版外壳里谁先谁后，按包名算出一个小数，几个插件不会撞上 */
  const lot = pkg => { let n = 7; for (const c of pkg) n = (n * 31 + c.codePointAt(0)) % 1_000_003; return n / 1_000_003 }
  /** 从别的地方过来：打开控制台，停在某个插件的某一页 */
  const open = (ctx, section, page) => { go(section, page); ctx.get?.('layout')?.selectPanel(ID) }

  /** dsh-fish 1.4.6 和更早的只把页面登记在「设置」里：也收进来，不让用户两头找。它升上来以后会自己接，这里就让开 */
  function adopt(slots) {
    const sync = () => {
      const [old, now] = [slots.entries('settings.section').find(e => e.options.id === 'fish'), hub.sections.get('fish')]
      if (now && !now.adopted || old?.component === now?.view) return
      old ? hub.sections.set('fish', { id: 'fish', title: '大肥鱼', icon: 'fish', order: 10, pages: [{ id: 'all', title: '大肥鱼', heading: '' }], view: old.component, key: 'fish:' + Math.random().toString(36).slice(2), adopted: true }) : hub.sections.delete('fish')
      tell()
    }
    sync()
    return slots.subscribe('settings.section', sync)
  }

  /**
   * 把一个插件接进控制台。
   * section：id、pkg（包名）、title、icon（ICONS 里的名字，或 24 格里的一条线）、order（小的在前）、
   * pages（[{ id, title, heading, lead, wide, bare }]，bare 的那页自己画满整块，heading 写成空的就不画标题）、view（组件，收 page、query、go），
   * feed 和 sum 可以不给：sum(读到的) 返回 { tone, text, todo: [{ text, page }], facts: [[名, 值]], acts: [{ text, run, kind, icon }] }。
   * every：读一次比较费的，写上最快多久读一次（毫秒）。
   */
  function join(ctx, section) {
    const { slots } = ctx
    const mine = { order: 50, icon: 'plug', ...section, key: section.id + ':' + Math.random().toString(36).slice(2) }
    const priority = -REV - lot(section.pkg)
    ctx.effect(() => {
      paint()
      hub.sections.set(mine.id, mine)
      tell()
      return () => { if (hub.sections.get(mine.id) === mine) { hub.sections.delete(mine.id); tell() } }
    }, section.pkg + ': console section')
    if (slots.entries && slots.subscribe) ctx.effect(() => adopt(slots), section.pkg + ': console adopt')
    const put = (options, component) => ctx.effect(() => slots.inject(options.name, () => slots.register(options, component), section.pkg + ': ' + options.name), section.pkg + ': ' + options.name)
    put({ name: 'main', key: ID, priority }, Console)
    put({ name: 'sidebar.panellist', id: ID, order: 12, label: () => NAME, priority }, Glyph)
    put({ name: 'sidebar.panellist.trailing', id: ID, priority }, Trailing)
    // DSH 的插件页里只留一个指路的，设置只有控制台这一处
    put({ name: 'plugins.bundle.config', key: section.pkg }, () => h('div', { className: 'mfc-pointer' }, h('span', null, `设置和状态都在侧栏的「${NAME}」里。`), h(Button, { kind: 'primary', onClick: () => open(ctx, mine.id) }, '打开控制台')))
  }

  return { REV, join, go, open, feed, useFeed, h, cls, Icon, Button, Switch, Tag, Dot, Group, Row, Notice, Empty }
}
// ---- 控制台外壳完 ----
    const React = require('react')
    const { useRef, useState } = React
    const { join, feed, useFeed, h, Button, Switch, Tag, Dot, Group, Row, Notice, Empty } = fishConsole(React)
    const api = '/api/fish-telegram/'
    const labels = {
      unpaired: '未配对', pairing: '等待验证', connecting: '连接中', listening: '正在收信',
      'waiting-for-session': '等待会话', 'bridge-missing': '未连接桥', 'wrong-bot': '账号不匹配',
      'poll-stopped': '收信中断', reconnecting: '正在重连', paused: '已暂停', error: '连接异常',
    }
    const tones = { listening: 'good', connecting: undefined, unpaired: undefined, paused: undefined, pairing: 'warn', reconnecting: 'warn', 'waiting-for-session': 'warn' }
    const toneOf = phase => phase in tones ? tones[phase] : phase && 'bad'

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
    // 正在改设置的时候不去读：读回来的是改之前的，会把刚点的那下盖掉
    let busyNow = ''
    const news = feed(() => busyNow && news.get().data || request('state'))

    function waitingText(phase, code) {
      if (phase === 'bridge-missing') return '没接上桥。请确认 @mochi-fish/fish-bridge 是 0.2.12 或更新（0.3.0 起装上就自动加载），单会话路由开着，再点重连。'
      if (phase === 'waiting-for-session') return '还没找到主会话。先看看是不是装了 dsh-fish，有没有打开过它的主会话。要是给 dsh-fish 的数据目录换过地方，fish-bridge 得用 0.3.0 或更新的；仍然找不到，就在桥的配置里写明 fishHome。找到后会自动接收。'
      if (phase === 'wrong-bot') return '当前机器人和配对记录不一致。请解除后重新配对。'
      if (phase === 'reconnecting') return '暂时连不上 Telegram，正在自动重连。'
      if (code === 409) return '其他程序或 webhook 正在收信。请停止另一端，再点重连。'
      if (code === 401 || code === 404) return 'Token 已失效。请解除配对后，用 BotFather 的新 Token 再次连接。'
    }
    /** 最近一次没发成的：什么时候、发给谁、为什么。断线那种说不准到没到，照实说 */
    function lastFailed({ status, groups = [], guests = [] }) {
      const f = status?.lastFailure
      if (!f) return
      const id = String(f.chat).replace(/^private:/, '').split(':')[0] // 访客写成 private:号，话题写成 群:话题
      const to = id === 'owner' ? '你' : groups.find(g => String(g.id) === id)?.title || (guests.some(g => String(g) === id) ? '访客 ' + id : id || '没写明的聊天')
      const when = new Date(f.at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
      return `${when}，发给${to}的${f.unsure ? '可能没送到' : '没发出去'}。${f.text ? f.text + '。' : ''}`
    }

    const CSS = `
.mft-step{display:grid;grid-template-columns:24px minmax(0,1fr);gap:12px;padding:16px 0}
.mft-step+.mft-step{border-top:.5px solid var(--line)}
.mft-step>span{display:grid;place-items:center;width:24px;height:24px;border-radius:50%;background:var(--module);font-size:12px;font-variant-numeric:tabular-nums}
.mft-step p{margin-top:2px;font-size:12px;line-height:18px;color:var(--dim)}
.mft-step .mfc-form{margin:10px 0 4px}
.mft-step a{color:var(--blue);text-underline-offset:3px}
.mft-counts{display:grid;grid-template-columns:repeat(3,1fr);padding:14px 0;border-top:.5px solid var(--line)}
.mft-counts dt{font-size:12px;line-height:18px;color:var(--dim)}
.mft-counts dd{font-size:18px;line-height:28px;font-variant-numeric:tabular-nums}
.mft-who{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
`

    function Telegram() {
      const pending = !!news.get().data?.pairing
      const { data, error: notice } = useFeed(news, pending ? 1600 : 10_000)
      const [busy, setBusy] = useState('')
      const [error, setError] = useState('')
      const [confirm, setConfirm] = useState(null)
      const [target, setTarget] = useState('')
      const [guestId, setGuestId] = useState('')
      const token = useRef(null)
      async function change(action, args = {}) {
        if (busyNow) return setError('上一步还在执行，请稍后再试。') // 走开又回来，按钮是亮的，上一步可能还没完
        setBusy(busyNow = action)
        setError('')
        try {
          news.set(await request(action, args))
          setConfirm(null)
          if (action === 'add') setTarget('')
          if (action === 'addGuest') setGuestId('')
        } catch (err) { setError(err.message) }
        finally { setBusy(busyNow = '') }
      }
      const button = (label, onClick, kind, icon) => h(Button, { size: 'sm', disabled: !!busy, kind, icon, onClick }, label)
      const toggle = (key, title, note) => h(Row, { title, note }, h(Switch, { label: title, on: data[key], disabled: !!busy, onChange: value => change('options', { key, value }) }))
      const submit = (name, label, disabled, icon) => h(Button, { type: 'submit', kind: 'primary', icon, disabled: !!busy || disabled }, busy === name ? '处理中…' : label)
      const step = (n, title, ...children) => h('div', { className: 'mft-step' }, h('span', null, n), h('div', null, h('strong', { className: 'mfc-row-title' }, title), ...children))

      function setup() {
        if (data.pairing) {
          const mins = Math.max(0, Math.ceil((data.pairing.until - Date.now()) / 60000))
          return h(Group, { title: '验证你的 Telegram 账号' },
            h(Row, {
              stack: true, title: '用你自己的账号打开 @' + data.pairing.username + ' 的私聊，点击「开始 / Start」。',
              note: '完成后这里会自动更新。这条链接仅供你本人打开，请勿转发。' + (mins ? '约 ' + mins + ' 分钟后失效。' : '链接即将失效。'),
            }, h(Button, { kind: 'primary', icon: 'external', href: data.pairing.link }, '打开 Telegram'), h(Button, { kind: 'quiet', disabled: !!busy, onClick: () => change('cancel') }, '取消配对')))
        }
        return h(Group, { title: '连接机器人', note: '分三步，做完就能在 Telegram 接着聊。' },
          step(1, '准备一个专用机器人',
            h('p', null, '在 Telegram 找到 ', h('a', { href: 'https://t.me/BotFather', target: '_blank', rel: 'noreferrer' }, '@BotFather'), '，发送 /newbot。为她创建一个没有被其他程序使用的机器人。')),
          step(2, '填入 Token',
            h('p', null, '填入 BotFather 给的 Token。配对会读取这个机器人的待收消息。'),
            h('form', {
              className: 'mfc-form', onSubmit: event => {
                event.preventDefault()
                const value = token.current.value.trim()
                token.current.value = ''
                change('pair', { token: value })
              },
            },
            h('input', { ref: token, className: 'mfc-input', type: 'password', required: true, placeholder: 'Bot Token', 'aria-label': 'Bot Token', autoComplete: 'off', spellCheck: false }),
            submit('pair', '验证并连接')),
            h('p', null, 'Token 保存在运行 DSH 的电脑上。不会写入对话。')),
          step(3, '在私聊按下「开始」',
            h('p', null, '验证通过后会出现一次性链接。只有打开链接的账号能以主人身份私聊。群聊需另外添加。')))
      }

      function allowlist(privateChat) {
        const items = privateChat ? data.guests.map(id => ({ id })) : data.groups
        const value = privateChat ? guestId : target
        const add = privateChat ? 'addGuest' : 'add'
        const label = privateChat ? '添加访客' : '添加群聊'
        return h(Group, {
          title: privateChat ? '私聊白名单' : '群聊白名单',
          note: privateChat
            ? '填写对方的数字用户 ID。访客直接私聊机器人即可，无需配对。消息进入同一会话，访客没有主人权限，图片和贴纸只显示说明。'
            : '先把机器人加入群聊。只在有人 @ 她或回复她时送入主会话，同一话题里的回复留在原话题。',
        },
        h('form', { className: 'mfc-row', onSubmit: event => {
          event.preventDefault()
          change(add, { target: value.trim() })
        } }, h('div', { className: 'mfc-form' },
          h('input', {
            value, className: 'mfc-input', placeholder: privateChat ? 'Telegram 数字用户 ID' : 't.me 链接、@群名或群 ID', required: true, 'aria-label': label,
            inputMode: privateChat ? 'numeric' : 'text', autoComplete: 'off', spellCheck: false,
            onChange: event => (privateChat ? setGuestId : setTarget)(event.target.value),
          }), submit(add, label, !value.trim(), 'plus'))),
        privateChat && data.status?.guests === false && h('div', { className: 'mfc-row' }, h(Notice, { tone: 'warn', role: 'alert' }, '现在的 fish-bridge 太旧，访客的私聊收不进来。请把 @mochi-fish/fish-bridge 升到 0.2.12 或更新。')),
        !items.length && h(Row, { note: privateChat ? '目前只接收已配对账号的私聊。' : '还没有添加群聊。' }),
        items.map(g => h(Row, {
          key: g.id,
          title: h('span', { className: 'mft-who' }, privateChat ? '访客 · ' + g.id : g.title || 'Telegram 群', g.forum && h(Tag, null, '话题群')),
          note: confirm === g.id ? privateChat ? '停止接收这位访客的私聊。' : '停止接收这个群的消息，机器人仍留在群里。' : !privateChat && String(g.id),
        }, confirm === g.id ? [
          h(Button, { key: 'no', size: 'sm', kind: 'quiet', disabled: !!busy, onClick: () => setConfirm(null) }, '取消'),
          h(Button, { key: 'yes', size: 'sm', kind: 'danger', disabled: !!busy, onClick: () => privateChat ? change('removeGuest', { target: String(g.id) }) : change('remove', { target: g.id }) }, '确认移除'),
        ] : button('移除', () => setConfirm(g.id), 'quiet'))))
      }

      const state = data?.status || {}
      const ready = data?.paired && data.paused !== undefined
      // 桥缺了什么另有一条，写得更细，这里就不再说一遍
      const warning = error || notice || data?.error || (!(data?.bridge && state.phase === 'bridge-missing') && waitingText(state.phase, state.code))
      const name = data?.username || data?.pairing?.username
      return h('div', { className: 'mfc-group', style: { gap: 28 }, 'aria-busy': !!busy },
        h('style', null, CSS),
        h(Group, null,
          h(Row, {
            title: name ? '@' + name : data?.paired ? '已配对的机器人' : '还没有连接机器人',
            note: h(Dot, { tone: notice ? 'bad' : toneOf(state.phase), role: 'status' }, labels[state.phase] || (notice ? '未连接' : '读取中')),
          },
          ready && !data.paused && button('重连', () => change('reconnect'), 'quiet', 'refresh'),
          ready && button(data.paused ? '恢复连接' : '暂停连接', () => change('options', { key: 'paused', value: !data.paused }), data.paused ? 'primary' : 'line')),
          ready && !data.paused && h('dl', { className: 'mft-counts', 'aria-label': '本次连接' },
            [['收到消息', state.received], ['随信看图', state.withPicture], ['发出消息', state.sent]].map(([label, value]) => h('div', { key: label }, h('dt', null, label), h('dd', null, value || 0)))),
          ready && !data.paused && !!state.failed && h(Row, { title: `有 ${state.failed} 条没发成`, note: state.lastFailure && '最近一次：' + lastFailed(data) })),
        warning && h(Notice, { tone: error || notice || data?.error ? 'bad' : 'warn', role: 'alert', action: notice && button('刷新', news.pull, 'line', 'refresh') }, warning),
        data?.bridge && h(Notice, { tone: 'warn', role: 'alert' }, data.bridge.text, data.bridge.command && h('div', null, h('code', null, data.bridge.command))),
        data && !data.paired && setup(),
        ready && h(Group, { title: '照片与贴纸', note: '开启后，图片会随消息交给当前模型，DSH 可能长期保存附件。动态贴纸尽量展示四帧。无法解码时会标明只有缩略图或没有画面。' },
          toggle('images', '私聊直接看图', '只对你配对的私聊生效。支持照片、图片文件和贴纸。'),
          toggle('groupImages', '白名单群直接看图', '包括随消息引用的画面。未被点名的群消息不会触发下载。')),
        ready && allowlist(true),
        ready && allowlist(false),
        ready && h(Group, { title: '机器人权限', note: '普通文字和表情可跨渠道发送。机器人能发往哪些聊天由 Telegram 决定。' },
          toggle('operations', '启用完整 Bot API', '她自己醒来或与你单独交谈时，可按机器人已有权限管理群、编辑消息、收发文件。群里可表态、显示输入状态，或按你的要求删掉你刚发的这条消息。切换此项会重新连接。')),
        data?.paired && h(Group, { title: '解除配对' },
          h(Row, {
            title: confirm === 'forget' ? '确定要解除吗？' : undefined,
            note: confirm === 'forget'
              ? '解除后会清除本机 Token、白名单和贴纸索引。聊天记录、已存附件与交换文件保留，Telegram 里的机器人不受影响。'
              : data.paused ? '暂停期间不收发 Telegram 消息。' : '统计从本次连接开始，重连后重置。',
          }, confirm === 'forget' ? [
            h(Button, { key: 'no', size: 'sm', kind: 'quiet', disabled: !!busy, onClick: () => setConfirm(null) }, '取消'),
            h(Button, { key: 'yes', size: 'sm', kind: 'danger', disabled: !!busy, onClick: () => change('forget', { confirm: true }) }, '确认解除配对'),
          ] : button('解除配对', () => setConfirm('forget'), 'danger'))))
    }

    /** 总览上怎么说。出了要人动手的事才算「等你看一眼」，正在连、正在重连的不算 */
    function sum({ data, error }) {
      if (!data) return { tone: error ? 'bad' : undefined, text: error || undefined }
      const { phase, received, withPicture, sent, failed } = data.status ?? {}
      const stuck = data.paired && !data.paused && (data.error || data.bridge?.text || ['bridge-missing', 'wrong-bot', 'poll-stopped', 'error'].includes(phase) && (waitingText(phase, data.status.code) ?? 'Telegram 收信停了。'))
      const change = body => async () => news.set(await request('options', body))
      return {
        tone: toneOf(phase) === 'bad' ? 'bad' : error ? 'warn' : toneOf(phase), // 读不到新的，就别拿旧的当现在
        text: error ? '刚才没读到新的状态：' + error : [labels[phase], data.username && '@' + data.username].filter(Boolean).join('　'),
        todo: stuck ? [{ text: 'Telegram：' + (labels[phase] ?? '连接异常') }] : [],
        facts: data.paired && !data.paused ? [['收到消息', received || 0], ['随信看图', withPicture || 0], ['发出消息', sent || 0], ...failed ? [['没发成', failed]] : []] : [],
        acts: data.paired && data.paused !== undefined ? [data.paused
          ? { text: '恢复连接', run: change({ key: 'paused', value: false }) } : { text: '暂停连接', run: change({ key: 'paused', value: true }) }] : [],
      }
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        join(ctx, {
          id: 'telegram', pkg: '@mochi-fish/fish-telegram', title: 'Telegram', order: 40, view: Telegram, feed: news, sum,
          icon: 'M2.500 10.500 21 3.500l-3.500 17-6.500-5-3 3-1-5.500 9.500-6.500-7.500 7.500',
          pages: [{ id: 'telegram', title: 'Telegram', lead: '让她在 Telegram 接着聊，和桌面共用同一段记忆。' }],
        })
      },
    }
  },
})
