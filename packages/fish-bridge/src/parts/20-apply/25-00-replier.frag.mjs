  // ---- 13. 回复器 ----
  // 说不说、说什么是她定的；发到群里时，那句话的说法交给 MaiBot 的回复器，按模型卡的「单轮契约折叠」格式喂进去
  let replierCache = { stamp: undefined, config: null }
  const replierConfig = () => {
    if (!LB_FEAT.replier) return null // 第 54 条
    const stamp = lbStamp(REPLIER_CONFIG) // 没有配置文件就是不启用
    if (!lbStampSame(replierCache.stamp, stamp)) {
      let config = null
      try {
        const raw = JSON.parse(readFileSync(REPLIER_CONFIG, 'utf8'))
        const merged = { ...REPLIER_DEFAULTS }
        for (const key of Object.keys(REPLIER_DEFAULTS)) if (raw?.[key] !== undefined) merged[key] = raw[key]
        if (typeof merged.url === 'string' && /^https?:\/\//.test(merged.url)) config = merged
      } catch { /* 坏了就当没配*/ }
      replierCache = { stamp, config }
      status.replier.state = config === null ? 'off' : 'on'
    }
    return replierCache.config
  }
  const replierCovers = (config, address) => (Array.isArray(config.chats) ? config.chats : []).some((p) =>
    typeof p === 'string' && (p.endsWith('*') ? address.startsWith(p.slice(0, -1)) : address === p))
  /** 模型卡 2.2 节的 system + 折叠成一条的 user（群里最近的话来自第 11 条记下的那些）*/
  const replierPrompt = (config, gid, text) => {
    const name = String(config.name)
    const system = [`你的名字是${name}，也有人叫你${config.nicknames}。`, String(config.persona), '', REPLIER_RULES].join('\n')
    const since = Date.now() - GROUP_CONTEXT_HOURS * 3600_000
    const lines = gid === undefined ? [] : groupOf(gid).lines.filter((l) => l.at >= since).slice(-REPLIER_CONTEXT_MAX)
    const who = (l) => (l.self ? `${name}(你)` : String(l.who).replace(lbDynRe(() => String.raw`（(?:他|(?:${OWNER_ALT()}))）$`, ""), ''))
    // 主人的名字后面那个记号（第 11 条）：是「（主人）」，以前是「（他）」，groups.json 里存着的旧句子还带着，两种都剥。
    // 正文里也有：别人 @ 主人换出来的「@名字（主人）」、戳一戳那几句。只剥主人用过的名字后面的，别人自己写的括号不动
    const ownerNames = new Set([groupNames.get(OWNER_QQ), ...Object.values(groups).flatMap((g) => (Array.isArray(g?.lines) ? g.lines : []).filter((x) => x?.uid === OWNER_QQ && !x.self).map((x) => x.who))]
      .map((x) => lbDynRe(() => String.raw`^(.+)（(?:他|(?:${OWNER_ALT()}))）$`, "").exec(String(x ?? ''))?.[1]).filter(Boolean))
    const unmark = (s) => [...ownerNames].reduce((t, n) => t.replaceAll(`${n}（他）`, n).replaceAll(`${n}（${OWNER()}）`, n), String(s))
    const said = (l) => unmark(l.text).replace(/@你/g, `@${name}`)
    const target = [...lines].reverse().find((l) => !l.self)
    const user = [
      '你正在qq群里聊天，下面是群里正在聊的内容',
      `其中标注 ${name}(你) 的发言是你自己的发言，请注意区分:`,
      `当前时间：${new Date().toLocaleString('sv-SE')}`,
      '',
      ...lines.map((l) => `${who(l)}：${said(l)}`),
      '',
      ...(target !== undefined ? [`现在${who(target)}说的：${said(target)}。引起了你的注意。`, ''] : []),
      // 照 MaiBot 的 planner 写法（maisaka_generator_base._build_reply_reference_lines）：回复指引 + 关键信息参考。
      // 直接写「你想说的意思：原句」时，它多半照抄，或者自己编
      '【回复信息参考】',
      '回复指引：',
      `回应${target !== undefined ? who(target) : '群里'}，按${name}想说的意思来，用你自己平时的说法，短一点，别照抄，也别加她没说的事。`,
      '',
      '关键信息参考：',
      `${name}想说的是：${text}`,
      '',
      `根据以上对话和指引，以${name}的身份说一句话。不要超过50字。现在，你说：`,
    ].join('\n')
    return { system, user, target }
  }
  /**
   * 返回 { text }（回复器的说法）、{ drifted: true }（改得离她的意思太远）、{ failed: true }（连不上）、
   * { off: true }（回复器没开或不管这个聊天）或 {}（她没要）；除第一种都发原话。optIn 是她在开头写了「润：」
*/
  const replierSay = async (address, gid, text, optIn = false) => {
    const config = replierConfig()
    if (config === null || !replierCovers(config, address)) return { off: true }
    if (!optIn && config.always !== true) return {}
    if (REPLIER_VERBATIM_RE.test(text) || [...text].length > REPLIER_VERBATIM_CHARS) {
      status.replier.verbatim += 1
      return {}
    }
    const { system, user, target } = replierPrompt(config, gid, text)
    if (target !== undefined && REPLIER_UNSEEN_RE.test(String(target.text))) {
      status.replier.verbatim += 1
      return {}
    }
    const started = Date.now()
    try {
      const res = await fetch(`${String(config.url).replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(config.apiKey ? { authorization: `Bearer ${config.apiKey}` } : {}) },
        // 模型卡第三节的采样参数；enable_thinking 必须是 false
        body: JSON.stringify({
          model: config.model,
          messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
          temperature: 0.7, top_p: 0.95, max_tokens: 256, repetition_penalty: 1.15,
          chat_template_kwargs: { enable_thinking: false },
        }),
        signal: AbortSignal.timeout(Number(config.timeoutMs) || REPLIER_DEFAULTS.timeoutMs),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const body = await res.json()
      let out = String(body?.choices?.[0]?.message?.content ?? '')
        .replace(/<think>[\s\S]*?<\/think>/g, '').replace(/<\/?think>/g, '')
        .replace(/\s+/g, ' ').trim()
      out = out.replace(new RegExp(`^${String(config.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\(你\\))?[：:]\\s*`), '')
        .replace(/^["“「](.*)["”」]$/, '$1').trim()
      if (out === '' || [...out].length > REPLIER_OUT_MAX) throw new Error(`回复器给的不像一句话（${[...out].length} 字）`)
      status.replier.lastMs = Date.now() - started
      if (!keepsMeaning(text, out)) {
        status.replier.drifted += 1
        status.replier.lastDrift = `${new Date().toISOString()} ${[...out].slice(0, 60).join('')}`
        return { drifted: true }
      }
      status.replier.used += 1
      return { text: out }
    } catch (err) {
      status.replier.failed += 1
      status.replier.lastError = `${new Date().toISOString()} ${String(err?.message ?? err).slice(0, 160)}`
      warn(`回复器没用上，按她的原话发：${err?.message ?? err}`)
      return { failed: true }
    }
  }

