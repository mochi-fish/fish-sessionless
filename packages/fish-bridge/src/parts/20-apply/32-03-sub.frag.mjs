  // ---- 身体（另外装的程序，配置的 body 起它）----
  const vrcBodySend = (op) => {
    if (vrc.body === null || !vrc.body.stdin?.writable) return false
    try { vrc.body.stdin.write(JSON.stringify(op) + '\n'); return true } catch { return false }
  }
  const vrcOnBody = (child, e) => {
    if (e.ev === 'ready') child.ready = true
    if (e.ev === 'bye') child.byeSeen = true
    if (vrc.body !== child) return // 已经换掉的那个身体说的话不算
    if (e.ev === 'server') vrc.serverUp = e.up === true
    else if (e.ev === 'doing') {
      vrc.doing = e.free ? '' : e.stopped ? '站着' : Array.isArray(e.steps) ? `按顺序做：${e.steps.join(' → ')}；做完就站着（身体还由动作模型带着，free 交还给游戏）` : e.once ? `${e.motion}，做一次就站着（身体还由动作模型带着，free 交还给游戏）` : `${e.motion}${e.seconds > 0 ? `（${e.seconds} 秒，之后站着）` : '（一直做）'}`
      if (e.free && e.reason === 'server') vrcRecent('动作模型断了，身体交还给了游戏')
      if (e.free && e.reason === 'stall') vrcRecent('动作模型几秒没动静，身体交还给了游戏')
    } else if (e.ev === 'error') vrcError(`身体：${e.message}`)
    statusDirty = true
  }
  const vrcBodyStart = (cfg, gen) => {
    // 身体是另外装的程序，只照配置的 body 起（vrcConfig 没写 body 就不接；这里再守一道）
    if (!Array.isArray(cfg.body) || cfg.body.length === 0) { vrcError('配置里没写身体怎么起（body）'); return false }
    const [cmd, ...pre] = cfg.body
    // 9001 不听：attach 用不着那台发回来的东西，听了反而会抢掉主人别的 OSC 工具的包
    const args = [...pre, '--server', String(cfg.motionServer.url), '--osc-port', String(cfg.oscIn), '--listen-port', '0', '--loco', cfg.loco ? '1' : '0',
      ...(cfg.oscIn === 9000 ? ['--allow-9000'] : [])]
    const logFd = vrcLogFd('body.log')
    let child
    try { child = spawn(cmd, args, { stdio: ['pipe', 'pipe', logFd], windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } }) } catch (err) {
      vrcError(`身体起不来：${err?.message ?? err}`)
      return false
    } finally { vrcCloseFd(logFd) }
    Object.assign(child, { oscPort: cfg.oscIn, byeSeen: false, ready: false, gone: false })
    vrc.body = child
    let buf = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (d) => {
      const lines = (buf + d).split('\n')
      buf = lines.pop() ?? ''
      for (const line of lines) { try { vrcOnBody(child, JSON.parse(line)) } catch { /* 不是 JSON 的行不管 */ } }
    })
    child.stdin.on('error', () => {})
    const gone = (why) => {
      if (child.gone) return
      child.gone = true
      void vrcBodyGone(child, gen, why).catch(vrcError)
    }
    child.once('error', (err) => gone(String(err?.message ?? err)))
    child.once('close', (code) => gone(`退出了（${code}）`))
    return true
  }
  // 身体没了：它没来得及交还就由桥交还。还接着的话：起不来（没报过 ready）就不接了；起来过的重起一次（新起的一启动就先交还），一分钟里第二次就不接了
  const vrcBodyGone = async (child, gen, why) => {
    if (vrc.body === child) { vrc.body = null; vrc.serverUp = false }
    if (!child.byeSeen) await vrcReleaseOsc(child.oscPort)
    if (gen !== vrc.gen || !vrc.wanted || vrc.stopping) return
    vrcError(`身体${why}`)
    if (!child.ready) {
      await vrcStop((closed) => `（VRChat 那边的身体进程起不来，头顶的字和动作都用不了，身体已经交还${closed ? '，动作模型关了' : ''}；要的话再 join）`)
      return
    }
    const now = Date.now()
    vrc.bodyDeaths = vrc.bodyDeaths.filter((t) => now - t < 60_000)
    vrc.bodyDeaths.push(now)
    if (vrc.bodyDeaths.length >= 2) {
      await vrcStop((closed) => `（VRChat 那边的身体进程一分钟里退了两次，头顶的字和动作都用不了，身体已经交还${closed ? '，动作模型关了' : ''}；要的话再 join）`)
      return
    }
    status.vrc.bodyRestarts += 1
    vrc.doing = ''
    if (!vrcBodyStart(vrcCfg(), gen)) await vrcStop((closed) => `（VRChat 那边的身体进程起不来，头顶的字和动作都用不了，身体已经交还${closed ? '，动作模型关了' : ''}；要的话再 join）`)
  }
