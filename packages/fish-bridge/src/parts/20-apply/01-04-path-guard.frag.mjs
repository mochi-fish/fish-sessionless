  // ---- 路径挡板：她和帮手办她托的事时，碰证据账的一律不办（默认）----
  // 挂在第 36 条那道门后面：家目录或更上层的搜索、~ 开头的 grep / glob、\\ 开头的路径照旧由原来的门先拒；
  // 她那边原来后面那几道门（身份副本 / 账本、豆包）本来就会拒的也交给它们，原有的拒绝的话一个字不变，只多出「碰到证据账」这一种。
  const LEDGER_SEP = process.platform === 'win32' ? '\\' : '/'
  const ledgerNorm = (p) => { const y = String(p).replace(/[\\/]+$/, ''); return process.platform === 'win32' ? y.toLowerCase().replaceAll('/', '\\') : y }
  /** 挡的根：写者算出来的根（有的话）+ 家目录下的默认位置；每个取 realpath（存在时）和 fishRealish 两种写法*/
  const ledgerRoots = () => {
    const out = new Set()
    for (const r of [ledgerRootDir, join(homedir(), '.dsh-fish-ledger')]) {
      if (typeof r !== 'string' || r === '') continue
      out.add(ledgerNorm(fishRealish(resolve(r))))
      try { out.add(ledgerNorm(realpathSync.native(r))) } catch { /* 不在就只按字面*/ }
    }
    out.delete('')
    return [...out]
  }
  const ledgerUnder = (abs, roots) => { const a = ledgerNorm(abs); return roots.some((r) => a === r || a.startsWith(r + LEDGER_SEP)) }
  const ledgerOver = (abs, roots) => { const a = ledgerNorm(abs); return roots.some((r) => r.startsWith(a + LEDGER_SEP)) }
  /** 照 fishOffLimits 的认法化成真位置：展开 ~（grep / glob 不展开）、整串 resolve、每段去 :流、fishRealish（账本的根在别的盘上时那块盘也取 realpath）*/
  const ledgerWhere = (p, cwd, search) => {
    let abs = resolve(typeof cwd === 'string' && cwd !== '' ? cwd : FISH_HOME, search ? p : fishExpandHome(p))
    if (process.platform === 'win32') abs = abs.slice(0, 2) + abs.slice(2).replace(/:[^\\/]*/g, '')
    return fishRealish(abs, typeof ledgerRootDir === 'string' && ledgerRootDir !== '' ? [ledgerRootDir] : [])
  }
  /** 原来的门已经会拒的写法（太长、\\ 开头、grep / glob 的 ~）：路径这一条不判（帮手那边退到按字面认）*/
  const ledgerOdd = (p, search) => p.length > FISH_PATH_MAX || fishOddPrefix(p) || (search && fishTilde(p))
  const ledgerStrings = (v, out, depth, onlyPaths, key) => {
    if (typeof v === 'string') { if (!onlyPaths || LEDGER_PATH_KEY.test(key)) out.push(v) }
    else if (depth < 4 && v !== null && typeof v === 'object') for (const [k, x] of Object.entries(v)) ledgerStrings(x, out, depth + 1, onlyPaths, Array.isArray(v) ? key : k)
    return out
  }
  /** 碰没碰证据账：'file' 路径类参数落在账本里；'search' grep / glob 的起点是账本、在账本里（她这边还有：是它的上级）；'text' 参数里写着 .dsh-fish-ledger；不碰是 null。
   * 帮手那边不判「上级」：从家目录、整个盘起的搜索目标不是账本，回她「这部分办不了」是错话 */
  const ledgerHit = (exec, name, mine) => {
    const roots = ledgerRoots()
    const raw = exec?.arguments
    let args = raw
    if (typeof args === 'string') { try { args = JSON.parse(args) } catch { args = {} } }
    if (args === null || typeof args !== 'object') args = {}
    const cwd = agentCwd(exec?.agent)
    const search = name === 'grep' || name === 'glob'
    const paths = []
    for (const k of FISH_FILE_ARG_KEYS) if (!(search && k === 'path') && typeof args[k] === 'string' && args[k] !== '') paths.push(args[k])
    // apply_patch 的头行路径（补丁太长、头行太多的交给原来的门，这一条跳过）
    if (name === 'apply_patch' && ![raw, args.input, args.patch].some((x) => typeof x === 'string' && x.length > FISH_PATCH_MAX)) {
      const lists = [fishPatchPaths(args.input), fishPatchPaths(args.patch), typeof raw === 'string' ? fishPatchPaths(raw) : []]
      if (!lists.some((x) => (x.heads ?? 0) > FISH_PATCH_HEADS_MAX)) paths.push(...lists.flat())
    }
    // glob 的 pattern 通配符前那段
    if (name === 'glob' && typeof args.pattern === 'string') { const base = args.pattern.split(/[*?[{]/)[0]; if (base !== '') paths.push(base) }
    for (const p of paths) if (!ledgerOdd(p, search) && ledgerUnder(ledgerWhere(p, cwd, search), roots)) return 'file'
    if (search) {
      const p = typeof args.path === 'string' && args.path !== '' ? args.path : '.'
      if (!ledgerOdd(p, true)) {
        const abs = ledgerWhere(p, cwd, true)
        if (ledgerUnder(abs, roots) || (mine && ledgerOver(abs, roots))) return 'search'
      }
    }
    if (LEDGER_SAY_TOOLS.has(name)) return null
    const strs = ledgerCmdTool(name)
      ? ledgerStrings(Object.fromEntries(Object.entries(args).filter(([k]) => !HELPER_PROSE_KEY.test(k))), [], 0, false, '')
      : ledgerStrings(name === 'grep' ? Object.fromEntries(Object.entries(args).filter(([k]) => k !== 'pattern')) : args, [], 0, true, '')
    if (typeof raw === 'string' && ledgerCmdTool(name) && Object.keys(args).length === 0) strs.push(raw)
    return strs.some((s) => LEDGER_WORD.test(s)) ? 'text' : null
  }
  /** guard 里第 36 条那道门后面调：拒绝的话（字符串）或 undefined*/
  const ledgerGuard = (exec) => {
    ledgerThrowAt('guard')
    try {
      const name = String(exec?.name ?? '')
      const agent = exec?.agent
      const mine = inFishWorkspace(agent)
      if (!mine && !watchHelperBusy(agent)) return undefined
      const hit = ledgerHit(exec, name, mine)
      if (hit === null) return undefined
      if (mine) {
        if (fishFileBlock(exec) !== undefined) return undefined
        if (name === 'doubao_paint' && doubaoPaintBlock(exec) !== undefined) return undefined
        ledger.guard[`${hit}Refused`] += 1
        statusDirty = true
        return LEDGER_REASON
      }
      ledger.guard.helperRefused += 1
      statusDirty = true
      return LEDGER_HELPER_REASON + (helperRun.mine ? '回她一句这部分办不了。' : HELPER_WAKE_NOTE)
    } catch {
      ledgerOops()
      return undefined
    }
  }

