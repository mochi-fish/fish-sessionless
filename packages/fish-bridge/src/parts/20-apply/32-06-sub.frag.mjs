  // ---- 聊天框：144 个字（按 UTF-16 算）、9 行以内一条；长的在句末拆开，前一条看得完再发下一条 ----
  const vrcChunks = (text) => {
    const pieces = []
    for (const line of String(text).replace(/\r\n?/g, '\n').split('\n').map((l) => l.trim()).filter(Boolean)) {
      let rest = line
      while (rest.length > VRC_CHAT_MAX) {
        const head = rest.slice(0, VRC_CHAT_MAX)
        const at = (marks) => Math.max(...marks.map((p) => head.lastIndexOf(p))) + 1
        let cut = at(['。', '！', '？', '!', '?', '…', '～', '~'])
        if (cut < VRC_CHAT_MAX / 3) cut = at(['，', '、', '；', ',', ';', ' '])
        if (cut < VRC_CHAT_MAX / 3) cut = VRC_CHAT_MAX
        if (/[\ud800-\udbff]/.test(rest[cut - 1] ?? '')) cut -= 1 // 不把一个 emoji 切成两半
        pieces.push(rest.slice(0, cut).trim())
        rest = rest.slice(cut).trim()
      }
      if (rest !== '') pieces.push(rest)
    }
    const chunks = []
    let cur = ''
    let lines = 0
    for (const p of pieces) {
      if (cur !== '' && (cur.length + 1 + p.length > VRC_CHAT_MAX || lines + 1 > VRC_CHAT_LINES)) { chunks.push(cur); cur = ''; lines = 0 }
      cur = cur === '' ? p : `${cur}\n${p}`
      lines += 1
    }
    if (cur !== '') chunks.push(cur)
    return chunks
  }
  const vrcGap = (chunk) => Math.min(15, Math.max(2, 1.5 + chunk.length * 0.12))
  // 不往公开场合说的：QZONE_NOT_PUBLIC 那些，再加这台电脑上的用户名、WSL 路径、她认识的 QQ 号和群号。
  // 先统一写法再查：全角半角、隐形字符、组合符号（变体选择符、keycap）去掉；号码之间夹一两个别的字（空格、逗号、斜杠、顿号）也认
  const vrcPrivateIds = () => {
    const ids = new Set((REACH_CHAT.match(/\d{5,}/g) ?? []))
    try { for (const k of Object.keys(JSON.parse(readFileSync(ONEBOT_CHAT_MAP, 'utf8')))) for (const d of k.match(/\d{5,}/g) ?? []) ids.add(d) } catch { /* 没有映射表 */ }
    return [...ids]
  }
  const VRC_NOT_PUBLIC = [/\/mnt\/[a-z]\/users\//i, /\/home\/[^/\s]+\//i, /\\\\wsl/i, /wsl\.localhost/i,
    new RegExp(basename(homedir()).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')]
  const vrcLeaks = (text) => {
    const probe = String(text).replace(QZONE_HIDDEN_CHARS, '').normalize('NFKC').replace(QZONE_HIDDEN_CHARS, '').replace(/[\p{Cf}\p{M}]/gu, '')
    if (QZONE_NOT_PUBLIC.some((re) => re.test(probe)) || VRC_NOT_PUBLIC.some((re) => re.test(probe))) return true
    const digits = probe.replace(/(?<=\d)\D{1,2}(?=\d)/g, '')
    return vrcPrivateIds().some((id) => digits.includes(id))
  }
  if (vrcOn) {
    channels.set('vrc', {
      send: async (chat, text) => {
        if (chat !== 'chatbox') throw new Error('VRChat 里只能发到 vrc:chatbox（头顶的字）')
        if (vrc.state !== 'online') throw new Error('你现在没接着 VRChat')
        const others = vrcOthers()
        if (others !== '') { status.vrc.refused += 1; vrcTypingOff(); throw new Error(`这一轮里有${others}，头顶的字署的是${OWNER()}的号，这一轮先不发`) }
        if (vrcRetryBlind) { status.vrc.refused += 1; vrcTypingOff(); throw new Error(`${RETRY_BLIND_WHY}，头顶的字署的是${OWNER()}的号，这一轮先不发。${retryAskOwn()}`) }
        if (vrc.body === null) throw new Error('VRChat 那边的身体进程还没起来（或者断了），头顶的字这会儿发不出去')
        const out = String(text).replace(QZONE_HIDDEN_CHARS, '') // 先做出真要发的那份，再查它
        if (vrcLeaks(out)) throw new Error('这句里有不该在公开场合说的东西（本机路径、用户名、QQ 号、账号、联系方式这类），没发')
        const chunks = vrcChunks(out)
        if (chunks.length === 0) throw new Error('是空的')
        for (const c of chunks) if (!vrcBodySend({ op: 'chatbox', id: ++vrc.chatId, text: c, gap: vrcGap(c) })) throw new Error('身体那边断了，没发出去')
        status.vrc.chatbox += 1
        statusDirty = true
      },
    })
  }
