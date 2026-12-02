  // ---- 4. read_image 只写文件名时补路径（onebot 自己改名）；第 16、24 条 learn_meme 收图 ----
  ctx.on('tools/pre-execute', async (exec, next) => {
    // 第 16、24 条：她 learn_meme 收聊天里的图时填的是文件名；learn_meme 只收链接。图还在本机就读本地的，不在了才用那张图原来的 QQ 链接
    if (exec?.name === 'learn_meme' && exec.arguments !== null && typeof exec.arguments === 'object') {
      try { gateGiven.set(exec, exec.arguments) } catch { /* 第 52 条：记不上就按最后的参数判*/ }
      const given = String(exec.arguments.imageUrl ?? '').trim()
      if (given !== '' && !/^https?:\/\//i.test(given)) {
        const target = memeLocalUrlOf(given) ?? linkForPath(given)
        if (target !== null && setExecArg(exec, 'imageUrl', target)) {
          status.stickersKept = (status.stickersKept ?? 0) + 1
          statusDirty = true
        }
      }
    }
    if (exec?.name === 'read_image' && exec.arguments !== null && typeof exec.arguments === 'object') {
      // 她看到的图只写文件名（shortMedia）；只给文件名时补成 onebot 媒体目录里的完整路径
      for (const key of READ_IMAGE_PATH_KEYS) {
        const full = mediaFullPath(exec.arguments[key])
        if (full !== null) setExecArg(exec, key, full)
      }
    }
    return next()
  })
  ctx.on('tools/post-execute', async (exec, result, next) => {
    // 第 24 条：send_meme 给她的结果带上路径；learn_meme 找不到图时说人话，顺便记一笔好核对
    const replaceable = (d) => d?.kind === 'accept' && d.content === undefined && !Object.hasOwn(d, 'value')
    if (exec?.name === 'send_meme' && result?.isError !== true && isFishAgent(exec.agent)) {
      const decision = await next()
      const text = fishSendMemeResult(result?.value)
      if (text === null || !replaceable(decision)) return decision
      status.memeResults = (status.memeResults ?? 0) + 1
      statusDirty = true
      return { ...decision, content: [{ type: 'text', text }] }
    }
    if (exec?.name === 'learn_meme') {
      const decision = await next()
      const value = result?.value
      if (value?.ok === true) status.memeLearned = (status.memeLearned ?? 0) + 1
      if (value?.ok === false) {
        status.memeLearnFailed = (status.memeLearnFailed ?? 0) + 1
        status.memeLearnError = `${new Date().toISOString()} ${String(value.message ?? '').slice(0, 160)}`
      }
      statusDirty = true
      const given = String(exec.arguments?.imageUrl ?? '').trim()
      if (value?.ok === false && given !== '' && !/^https?:\/\//i.test(given) && isFishAgent(exec.agent) && replaceable(decision)) {
        return { ...decision, content: [{ type: 'text', text: `没找到这张图：${given}。聊天里的图填 [表情包:…]、[图片:…] 里的文件名；太久以前的可能已经清掉了。` }] }
      }
      return decision
    }
    return next()
  })

