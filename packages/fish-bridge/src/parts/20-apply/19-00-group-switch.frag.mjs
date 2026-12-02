  // ---- 23. 她自己管每个群送不送 ----
  const groupModeLine = (gid) => `qq:group:${gid}：${groupMode(gid)}，${GROUP_MODE_TEXT[groupMode(gid)]}`
  const groupSwitchTool = {
    name: GROUP_SWITCH_TOOL,
    description: '每个 QQ 群的消息送不送到你这儿，一个群一个设置，重启后还在。mode：all 照旧；at 只有叫到你才送（@、回复你、戳你），送的时候带上你没看到的几句（最多 20 句、6 小时内）；off 都不送，@ 也不送。'
      + '私聊不受影响。群里的话照样记着，qq_history 能翻，im_send 能发。不填 mode 是看现在的设置。',
    parameters: {
      type: 'object',
      properties: {
        chat: { type: 'string', description: '地址：qq:group:群号；不填就列出设过的群' },
        mode: { type: 'string', enum: ['all', 'at', 'off'], description: 'all / at / off' },
      },
    },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, message: { type: 'string' } } },
      render: (_args, value) => [{ type: 'text', text: String(value?.message ?? '') }],
    },
    async execute(args) {
      const chat = String(args?.chat ?? '').trim()
      if (chat === '') {
        if (args?.mode !== undefined && args.mode !== '') return { ok: false, message: 'chat 写成 qq:group:群号' }
        const set = Object.keys(groupModes)
        return { ok: true, message: set.length === 0 ? '没有设过的群，都是 all。' : set.map(groupModeLine).join('\n') + '\n其余的群都是 all。' }
      }
      const gid = /^(?:qq:)?(?:group:)?(\d+)$/.exec(chat)?.[1]
      if (gid === undefined) return { ok: false, message: 'chat 写成 qq:group:群号' }
      const notListed = `qq:group:${gid} 不在送来的名单里，本来就不会送到你这儿。`
      if (args?.mode === undefined || args.mode === '') {
        return { ok: true, message: groupBridge !== null && !groupWatched(groupBridge, gid) && groupModes[gid] === undefined ? notListed : groupModeLine(gid) }
      }
      if (args.mode !== 'all' && args.mode !== 'at' && args.mode !== 'off') return { ok: false, message: 'mode 填 all、at 或 off' }
      if (args.mode !== 'all') {
        if (groupBridge === null) return { ok: false, message: 'QQ 还没连上，过一会儿再设' }
        if (!groupWatched(groupBridge, gid)) return { ok: false, message: notListed }
      } else if (groupModes[gid] === undefined && groupBridge !== null && !groupWatched(groupBridge, gid)) {
        return { ok: false, message: notListed } // 没有条目又不在名单：别答「照旧」。有旧条目的照常清掉
      }
      if (args.mode === 'all') delete groupModes[gid]
      else groupModes[gid] = args.mode
      status.groups.modes = { ...groupModes }
      status.groups.switched = (status.groups.switched ?? 0) + 1
      note({ group: gid, mode: args.mode })
      writeStatus()
      if (args.mode !== 'all') {
        const pending = groupTimers.get(gid)
        if (pending !== undefined && (args.mode === 'off' || pending.kind !== 'poke')) {
          clearTimeout(pending.timer)
          groupTimers.delete(gid)
        }
      }
      try {
        writeFileSync(GROUP_SWITCH_FILE, JSON.stringify({ modes: groupModes }, null, 1))
      } catch (err) {
        warn(`群开关没存下来：${err?.message ?? err}`)
        return { ok: true, message: `${groupModeLine(gid)}。没存下来，重启后会变回原来的设置。` }
      }
      return { ok: true, message: groupModeLine(gid) }
    },
  }
  const addGroupSwitchTool = (agent) => {
    try { agent.ctx.tools.register(groupSwitchTool) } catch (err) { warn(`${GROUP_SWITCH_TOOL} 注册失败：${err?.message ?? err}`) }
  }
