  // ---- 根（和证据账核心的 ledgerRoot 逐条同语义：FISH_LEDGER_DIR → 是不是正式装的那份（测试副本不是）→ DSH_HOME / DSH_FISH_HOME → 家目录下的 .dsh-fish-ledger）----
  const gateRoot = ({ env, selfFile, liveFile, home, realpath }) => {
    try {
      const e = env ?? {}
      const h = typeof home === 'string' && home !== '' ? home : homedir()
      const rp = typeof realpath === 'function' ? realpath : (p) => realpathSync.native(p)
      const given = (s) => typeof s === 'string' && s !== ''
      const d = e.FISH_LEDGER_DIR
      if (given(d)) return isAbsolute(d) ? { root: resolve(d), why: 'env' } : { root: null, why: 'env-relative' }
      const real = (p) => { const abs = resolve(p); try { const r = rp(abs); return given(r) ? resolve(r) : abs } catch { return abs } }
      const key = (p) => (process.platform === 'win32' ? p.toLowerCase() : p)
      const same = (a, b) => key(real(a)) === key(real(b))
      if (!given(selfFile) || !given(liveFile) || !same(selfFile, liveFile)) return { root: null, why: 'not-live' }
      const tilde = (p) => (p === '~' ? h : p.startsWith('~/') || p.startsWith('~\\') ? join(h, p.slice(2)) : p)
      if (given(e.DSH_HOME) && !same(tilde(e.DSH_HOME), join(h, '.dsh'))) return { root: null, why: 'dsh-home' }
      if (given(e.DSH_FISH_HOME)) return { root: null, why: 'fish-home' }
      return { root: join(h, '.dsh-fish-ledger'), why: 'live' }
    } catch {
      return { root: null, why: 'not-live' }
    }
  }
  const gateRootInfo = (() => {
    try { return LB_TEST ? gateRoot({ env: LB_LEDGER_ENV(), selfFile: LB_SELF_FILE, liveFile: LB_LIVE_FILE, home: homedir() }) : lbLedgerRootOf() } catch { return { root: null, why: 'not-live' } }
  })()
  gateStat.root = gateRootInfo.why
  const GATE_WHY = LB_TEST ? gateRootInfo.why : 'live' // 正式装的按线上判缺省（gate.json 不在、读不出 = enforce）；测试副本照根的判法
  const GATE_FILE = gateRootInfo.root === null ? null : join(gateRootInfo.root, 'gate.json')
  const GATE_STATE_FILES = gateRootInfo.root === null ? null : { bridge: join(gateRootInfo.root, 'bridge', 'gate-state.json'), plugin: join(gateRootInfo.root, 'plugin', 'gate-state.json') }
  /** 根目录在不在：只有确实不在（ENOENT / ENOTDIR）才算不在（同 P0 核心的 exists）*/
  const gateRootThere = () => {
    if (gateRootInfo.root === null) return false
    try { statSync(gateRootInfo.root); return true } catch (e) { return !(e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) }
  }

