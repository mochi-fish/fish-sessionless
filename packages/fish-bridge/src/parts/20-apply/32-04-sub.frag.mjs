  // ---- 动作服务器：这里开的才这里关；开的时候在 VRC_DIR 留个记号，DSH 没来得及关它时，下一次 leave 认得出来 ----
  const VRC_SERVER_MARK = join(VRC_DIR, 'server-started')
  const vrcServerUp = (cfg) => portOpen(Number(cfg.motionServer.port))
  const vrcServerStart = async (cfg, gen) => {
    const ms = cfg.motionServer
    if (await vrcServerUp(cfg)) return
    if (gen !== vrc.gen) return
    const fd = vrcLogFd('motion-server.log')
    let child
    try { child = spawn(ms.start[0], ms.start.slice(1), { stdio: ['ignore', fd, fd], windowsHide: true }) } finally { vrcCloseFd(fd) }
    vrc.server = child
    vrc.serverStarted = true
    try { writeFileSync(VRC_SERVER_MARK, `${new Date().toISOString()} ${ms.port}\n`) } catch { /* 记号写不上：只是下次认不出 */ }
    child.once('error', () => {})
    let exited = false
    child.once('exit', () => { exited = true; if (vrc.server === child) vrc.server = null })
    const up = await waitUntil(async () => gen !== vrc.gen || exited || await vrcServerUp(cfg), 240_000)
    if (gen !== vrc.gen) return
    if (exited && !(await vrcServerUp(cfg))) {
      // 没起来就退了：不算这里开着一个
      vrc.serverStarted = false
      try { rmSync(VRC_SERVER_MARK, { force: true }) } catch { /* 删不掉就留着 */ }
      throw new Error('动作模型的进程起来就退了')
    }
    if (!up) throw new Error('动作模型四分钟没起来')
  }
  // 关了返回 true
  const vrcServerStop = async (cfg) => {
    if (!vrc.serverStarted) return false
    vrc.serverStarted = false
    const stop = cfg.motionServer.stop
    if (Array.isArray(stop) && stop.length > 0) await vrcRun(stop[0], stop.slice(1), 60_000)
    try { vrc.server?.kill() } catch { /* 已经退了 */ }
    vrc.server = null
    try { rmSync(VRC_SERVER_MARK, { force: true }) } catch { /* 删不掉就留着 */ }
    return true
  }
