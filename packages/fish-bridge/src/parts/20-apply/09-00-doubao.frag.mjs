  // ---- 34. 豆包画图 ----
  // 她工作区里的 doubao_paint：执行前补路径、填输出目录（宿主先跑 pre-execute 再查 guard，guard 看到的是补好的参数）；
  // 拦不拦在第 1 条的 guard 里（doubaoPaintBlock：只放 QQ 收到的图和她画过的图、只放输出到 DOUBAO_OUT、一次最多 DOUBAO_BATCH_MAX 张）；
  // 执行后把「没开调试端口」那句换掉。
  const DOUBAO_NO_PORT_TEXT = ('这次没画：' + OWNER() + '电脑上开着的豆包不是带调试端口开的（不是从' + OWNER() + '的桌面快捷方式或开机自启开的），插件连不上它。那个豆包是' + OWNER() + '正在用的程序，重不重开是' + OWNER() + '的事。')
  const DOUBAO_STATUS_DOWN_TEXT = ('豆包现在连不上：要么没开，要么开着但不是带调试端口开的。没开的话，doubao_paint 会自己把它带端口打开，窗口出现在' + OWNER() + '的桌面上；开着但没带端口的那个是' + OWNER() + '正在用的豆包，重不重开是' + OWNER() + '的事。')
  const DOUBAO_STATUS_NO_EXE_TEXT = ('豆包现在连不上，插件配置里写的豆包程序也找不到。这得' + OWNER() + '那边弄。')
  ctx.on('tools/pre-execute', async (exec, next) => {
    if (exec?.name !== 'doubao_paint' || !inFishWorkspace(exec.agent) || exec.arguments === null || typeof exec.arguments !== 'object') return next()
    const refs = exec.arguments.ref_images
    if (Array.isArray(refs)) {
      const full = refs.map(doubaoRefPath)
      if (full.some((p, i) => p !== refs[i]) && setExecArg(exec, 'ref_images', full)) status.doubao.filled += 1
    }
    // 没填、或填的不是字符串（插件对假值会退回她 home 里的 doubao-images）：填成 DOUBAO_OUT。填了别的字符串留给 guard 退回
    const out = exec.arguments.out_dir
    if (typeof out !== 'string' || out.trim() === '') setExecArg(exec, 'out_dir', DOUBAO_OUT)
    // 只给了一条 prompts、没给 prompt：插件当成单张，却去读 prompt（空的）报错
    const ps = doubaoPromptsOf(exec.arguments)
    if (ps.length === 1 && String(exec.arguments.prompt ?? '').trim() === '') setExecArg(exec, 'prompt', ps[0])
    statusDirty = true
    return next()
  })
  ctx.on('tools/post-execute', async (exec, result, next) => {
    if ((exec?.name !== 'doubao_paint' && exec?.name !== 'doubao_status') || !inFishWorkspace(exec.agent) || doubaoRefused.has(exec) || gateMadeOf(exec, result)) return next()
    const decision = await next()
    if (exec.name === 'doubao_paint') {
      status.doubao.paint += 1
      const message = String(result?.error?.message ?? (result?.isError === true ? JSON.stringify(result?.content ?? '') : ''))
      if (result?.isError === true) {
        status.doubao.failed += 1
        status.doubao.lastError = `${new Date().toISOString()} ${message.slice(0, 160)}`
      } else status.doubao.ok += 1
      statusDirty = true
      if (result?.isError === true && message.includes('没有开调试端口') && decision?.kind === 'accept') {
        status.doubao.noPort += 1
        return { kind: 'block', feedback: [{ type: 'text', text: DOUBAO_NO_PORT_TEXT }], ...(decision.additionalContexts !== undefined ? { additionalContexts: decision.additionalContexts } : {}) }
      }
      // 插件原话叫人去「插件设置里配置 doubaoAppExe」（这个键也不存在）
      if (result?.isError === true && message.includes('找不到豆包主程序') && decision?.kind === 'accept') {
        return { kind: 'block', feedback: [{ type: 'text', text: ('这次没画：豆包没开，插件配置里写的豆包程序也找不到，打不开它。这得' + OWNER() + '那边弄。') }], ...(decision.additionalContexts !== undefined ? { additionalContexts: decision.additionalContexts } : {}) }
      }
      // 批量回执：插件叫她重启豆包的那句换成桥的说法（第 41 条，豆包是主人在用的程序），宿主按插件自己的 render 重画回执。
      // 第 47 条：页面文字那道兜底（doubaoBatchError、doubaoNoPageText）删了：插件 0.5.1-local.1 起报错里只有命中的那几个词，不带页面上的字
      const batch = result?.isError !== true && Array.isArray(result?.value?.batch) ? result.value.batch : null
      if (batch !== null && decision?.kind === 'accept' && decision.content === undefined && !Object.hasOwn(decision, 'value')) {
        const fixed = batch.map((b) => (b !== null && typeof b === 'object' && typeof b.error === 'string' ? { ...b, error: doubaoRestartTrue(b.error) } : b))
        if (fixed.some((b, i) => b?.error !== batch[i]?.error)) {
          status.doubao.restartLine = (status.doubao.restartLine ?? 0) + 1
          return { ...decision, value: { ...result.value, batch: fixed } }
        }
      }
      // 单张的报错：同一句也换掉，别的原样
      const blocks = Array.isArray(result?.content) ? result.content : []
      const cleaned = blocks.map((c) => (c?.type === 'text' && typeof c.text === 'string' ? { ...c, text: doubaoRestartTrue(c.text) } : c))
      if (decision?.kind === 'accept' && cleaned.some((c, i) => c !== blocks[i] && c.text !== blocks[i].text)) {
        status.doubao.restartLine = (status.doubao.restartLine ?? 0) + 1
        if (result?.isError === true) return { kind: 'block', feedback: cleaned, ...(decision.additionalContexts !== undefined ? { additionalContexts: decision.additionalContexts } : {}) }
        if (decision.content === undefined && !Object.hasOwn(decision, 'value')) return { ...decision, content: cleaned }
      }
      return decision
    }
    const v = result?.value
    const replaceable = decision?.kind === 'accept' && decision.content === undefined && !Object.hasOwn(decision, 'value')
    if (result?.isError !== true && v?.cdpAlive === false && replaceable) return { ...decision, content: [{ type: 'text', text: v?.appExeExists === false ? DOUBAO_STATUS_NO_EXE_TEXT : DOUBAO_STATUS_DOWN_TEXT }] }
    return decision
  })

