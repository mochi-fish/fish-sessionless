  watchUrlSelfTest().then((r) => {
    status.watchUrl.selfTest = r
    if (r !== 'ok') warn(`第 59 条自查没过（${r}）：web_fetch、learn_meme 的网址一律不放`)
    writeStatus()
  }, () => {
    status.watchUrl.selfTest = 'failed:exception'
    warn('第 59 条自查出错：web_fetch、learn_meme 的网址一律不放')
    writeStatus()
  })
  ctx.on('tools/post-execute', async (exec, result, next) => {
    const name = String(exec?.name ?? '')
    // wincu 的 health 会回最前面那个窗口的标题（不出提示）：在她这儿、帮手办她的事时去掉
    if (/^mcp__(?:.+__windows_computer_use_|wincu__)health$/.test(name) && (inFishWorkspace(exec?.agent) || watchHelperBusy(exec?.agent))) {
      const decision = await next()
      const blocks = Array.isArray(result?.content) ? result.content : null
      if (decision?.kind !== 'accept' || decision.content !== undefined || Object.hasOwn(decision, 'value') || blocks === null) return decision
      let changed = false
      const out = blocks.map((b) => {
        if (b?.type !== 'text' || typeof b.text !== 'string') return b
        try {
          const j = JSON.parse(b.text)
          if (j === null || typeof j !== 'object' || !Object.hasOwn(j, 'activeWindow')) return b
          delete j.activeWindow
          changed = true
          return { ...b, text: JSON.stringify(j) }
        } catch { return b }
      })
      return changed ? { ...decision, content: out } : decision
    }
    const isLook = name === 'screen_look' || WINCU_LOOK_RE.test(name)
    if ((!WATCH_ALL.has(name) && !isLook) || !inFishWorkspace(exec?.agent)) return next()
    const decision = await next()
    const blocks = Array.isArray(result?.content) ? result.content : null
    const editable = decision?.kind === 'accept' && decision.content === undefined && !Object.hasOwn(decision, 'value') && blocks !== null
    if (isLook) {
      const grantedAt = watchLooking.get(exec)
      const mine = watchLooking.delete(exec)
      const wincu = name !== 'screen_look'
      // 这次许可里截下的图：这一轮能用 read_image 看
      if (mine && wincu) for (const m of resultText(result).matchAll(/[A-Za-z]:(?:\\\\|\\|\/)[^"\n]*?(?:windows-computer-use-[^\\/\s"']*\.png|wcu-wgc-[^\\/\s"']*\.png)/g)) watchShots.add(watchShotKey(m[0].replaceAll('\\\\', '\\')))
      // 没看成：许可照原来的时间退回，这一轮 5 分钟之内还能再试。screen_look 报错就是没看成；
      // wincu 报错时常常已经带回了界面树或截图，只有明确什么都没看到的那几种才退
      const nothingSeen = !wincu || ((WINCU_NO_CAPTURE_RE.test(resultText(result).trim()) || WINCU_OCR_LANG_RE.test(resultText(result))) && !WINCU_SAW_RE.test(resultText(result)))
      if (mine && result?.isError === true && nothingSeen) {
        lookPermit = { at: grantedAt }
        lookUsed = false
        status.watch.looks -= 1
        statusDirty = true
      }
      if (result?.isError !== true && editable) return { ...decision, content: [...blocks, { type: 'text', text: WATCH_LOOK_TAIL }] }
      return decision
    }
    if (name === 'hearing' && watchTrim.delete(exec) && editable) {
      const first = blocks.find((b) => b?.type === 'text' && typeof b.text === 'string')
      const head = first !== undefined ? first.text.split('\n')[0] : ''
      const why = watchBlind() ? `（${RETRY_BLIND_WHY}，听到的字先不给。）` : '（这一轮里有别人的话，听到的字不给。）'
      return { ...decision, content: [{ type: 'text', text: `${head}${head !== '' ? '\n' : ''}${why}` }] }
    }
    // 插件把麦克风那一路标成「我」、电脑在放的标成「视频」：在她这儿，主人说的话会被当成她自己说的
    if ((name === 'hear_recent' || name === 'hearing' || name === 'hear_now') && editable) {
      const fix = (s) => String(s).replaceAll('[我]', '[麦克风]').replaceAll('[视频]', '[电脑在放的]')
      const out = blocks.map((b) => (b?.type === 'text' && typeof b.text === 'string' ? { ...b, text: fix(b.text) } : b))
      if (out.some((b, i) => b !== blocks[i] && b.text !== blocks[i].text)) return { ...decision, content: out }
    }
    return decision
  })

