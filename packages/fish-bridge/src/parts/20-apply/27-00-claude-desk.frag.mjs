  // ---- 14. 和 Claude 说话（claude:desk）----
  // 替主人搭这些东西的 Claude（Claude Code 会话）有事要跟她商量：把话写进 CLAUDE_SAY，这里几秒内送进她的对话；
  // 她用 im_send 发到 claude:desk 的话追加进 CLAUDE_HEARD。标成 member：这一轮她用不了 helper（Claude 不能借她的手动电脑）。
  if (routerOn && LB_FEAT.desk) { // 第 54 条
    channels.set('claude', {
      send: async (chat, text) => {
        appendFileSync(CLAUDE_HEARD, JSON.stringify({ at: new Date().toISOString(), chat, text }) + '\n')
      },
    })
    let saying = false
    const deskTick = async () => {
      if (saying || !existsSync(CLAUDE_SAY)) return
      saying = true
      try {
        const text = readFileSync(CLAUDE_SAY, 'utf8').trim()
        rmSync(CLAUDE_SAY, { force: true })
        if (text !== '' && await route({ channel: 'claude', chat: 'desk', label: CLAUDE_LABEL, text, role: 'member' })) {
          status.claudeDesk = (status.claudeDesk ?? 0) + 1
          writeStatus()
        }
      } catch (err) {
        warn(`Claude 的话没送到她那里：${err?.message ?? err}`)
      } finally {
        saying = false
      }
    }
    const startDesk = () => {
      const timer = setInterval(() => { void deskTick() }, CLAUDE_TICK_MS)
      timer.unref?.()
      return () => clearInterval(timer)
    }
    if (typeof ctx.effect === 'function') ctx.effect(startDesk, 'local-bridge.claude-desk')
    else ctx.on('dispose', startDesk())
  }

