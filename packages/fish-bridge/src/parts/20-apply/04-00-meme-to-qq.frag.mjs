  // ---- 3. dsh-meme → QQ 原生图片 ----
  const memeAdapter = {
    name: 'qqbot_send_file',
    get description () {
      return (channels.has('telegram') ? 'Telegram 用 telegram:owner、telegram:private:用户ID、telegram:聊天ID 或 telegram:群ID:话题ID。表情包和 tg-sticker- 编号可发到 QQ 或 Telegram。' : '') + ('把一张图发到 QQ 聊天：表情包先用 send_meme 拿候选，file_path 填挑中那张的 absPath；doubao_paint 画的图，file_path 填回执里的路径。chat 填聊天地址（如 qq:group:' + EXAMPLE_GROUP() + '）。可以跟一句话一起发，也可以只发图。只接受表情包图库里的图片和 doubao_paint 画的图。')
    },
    parameters: {
      type: 'object',
      properties: {
        file_path: { type: 'string', description: 'send_meme 候选的 absPath，或 send_meme / meme_list 给的 path（如 memes/happy/deyi.jpg），或 doubao_paint 回执里的图片路径，原样传入' },
        chat: { type: 'string', description: ('发到哪个聊天，填消息标的地址，如 ' + ADDR_EXAMPLE + ' 或 qq:group:' + EXAMPLE_GROUP() + '；在某个 QQ 聊天自己的会话里可省略') },
      },
      required: ['file_path'],
    },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, message: { type: 'string' } } },
      render: (_args, value) => [{ type: 'text', text: String(value?.message ?? '') }],
    },
    async execute(args, exec) {
      const raw = typeof args?.file_path === 'string' ? args.file_path.trim() : ''
      if (raw === '') return { ok: false, message: 'file_path 不能为空：传 send_meme / meme_list 给的 path' }
      const targetChat = typeof args?.chat === 'string' ? args.chat.trim() : ''
      const nativeSticker = /^tg-sticker-[0-9a-f]{16}$/.test(raw)
      if (targetChat.startsWith('telegram:') || nativeSticker) {
        const tg = channels.get('telegram')
        if (!tg) return { ok: false, message: 'Telegram 还没接上，这次没发。' }
        try {
          if (targetChat.startsWith('telegram:')) {
            const destination = targetChat.slice('telegram:'.length)
            if (nativeSticker) {
              await tg.sticker(destination, raw, undefined, undefined, exec?.signal)
            } else {
              const file = realpathSync(resolveMemePath(raw))
              const ext = extname(file).toLowerCase()
              const stat = statSync(file)
              if (!memeLocations().roots.some(root => isInside(file, root)) || !MEME_IMAGE_EXT.has(ext) ||
                  !stat.isFile() || stat.size > MEME_MAX_BYTES || sniffImageExt(file) === null) {
                return { ok: false, message: '请用 send_meme 给的图库图片或 Telegram 贴纸编号。' }
              }
              await tg.sticker(destination, null, readFileSync(file), ext, exec?.signal)
            }
            return { ok: true, message: '已发出 Telegram 贴纸。' }
          }
          const chat = targetChat.replace(/^qq:/, '')
          if (!/^(?:private|group):\d+$/.test(chat)) return { ok: false, message: '请填写目标 QQ 或 Telegram 地址。' }
          if (typeof groupBridge?.sendSegments !== 'function') return { ok: false, message: 'QQ 还没接上，这次没发。' }
          const data = await tg.forQQ(raw)
          await groupBridge.sendSegments(chat, [{ type: 'image', data: { file: 'base64://' + data.toString('base64') } }])
          if (chat.startsWith('group:')) groupSpoke(chat.slice(6), '[表情包]')
          return { ok: true, message: '已作为 QQ 表情图片发出。' }
        } catch (err) {
          if ([429, 498, 499].includes(err?.code)) return { ok: false, message: `没发出去：${err.message}` } // 限流等不起、被停下、中途断开，不是贴纸的错
          if (err?.code >= 400 && err?.code < 500) return { ok: false, message: '发送被拒绝，请检查聊天地址、发言权限和贴纸格式。' }
          return { ok: false, message: '无法确认表情是否发出，请勿重复发送。' }
        }
      }

      let file
      // 第 34 条：doubao_paint 画的图（只写文件名也认）
      const own = doubaoOwnImage(raw)
      try { file = realpathSync(own ?? resolveMemePath(raw)) } catch { return { ok: false, message: '找不到这张图：' + raw } }
      const drawn = isInside(file, DOUBAO_OUT)
      if (!drawn && !memeLocations().roots.some((root) => isInside(file, root))) {
        return { ok: false, message: '只能发表情包图库里的图片（用 send_meme / meme_list 给的 path）和 doubao_paint 画的图' }
      }
      const ext = extname(file).toLowerCase()
      if (!MEME_IMAGE_EXT.has(ext) || (drawn && (/:/.test(file.slice(2)) || !statSync(file).isFile() || sniffImageExt(file) === null))) return { ok: false, message: '不是图片文件：' + raw }
      const size = statSync(file).size
      if (size > (drawn ? DOUBAO_SEND_MAX_BYTES : MEME_MAX_BYTES)) return { ok: false, message: '图片太大了（' + size + ' 字节）' }

      const chat = typeof args?.chat === 'string' ? args.chat.trim().replace(/^qq:/, '') : ''
      const send = ctx.tools.get('qq_send_image', exec?.agent)
      if (typeof send?.execute === 'function') {
        if (drawn && size > DOUBAO_ONEBOT_MAX_BYTES) return { ok: false, message: '图片太大了（' + size + ' 字节）：这个会话里 QQ 一次最多发 8MB 的图' }
        // 复制进 onebot 的媒体目录：qq_send_image 只读它白名单里的路径。按内容命名，同一张图不重复落盘。
        const digest = createHash('sha1').update(readFileSync(file)).digest('hex')
        const dest = join(MEME_OUTBOX, digest + ext)
        if (!existsSync(dest)) {
          mkdirSync(MEME_OUTBOX, { recursive: true })
          copyFileSync(file, dest)
        }
        await send.execute({ sources: [dest], ...(chat !== '' ? { chat_id: chat } : {}) }, exec)
        if (drawn) {
          status.doubao.sent += 1
          note({ session: String(exec?.agent?.session?.id ?? ''), doubaoSent: file })
          writeStatus()
          return { ok: true, message: '已作为 QQ 图片发出。回复正文只写普通文字，不要再写 [表情: …] 或贴路径。' }
        }
      } else {
        // 她的主会话里没有 onebot 的 qq_* 工具（它只注册在每个聊天自己的会话上）：照 qq_send_image 的做法，
        // 读成 base64 直接交给 onebot 的 sendSegments（NapCat 在另一台机器上，传不了本地路径）
        if (!/^(private|group):\d+$/.test(chat)) return { ok: false, message: ('chat 要填发到哪个聊天，比如 qq:group:' + EXAMPLE_GROUP()) }
        if (typeof groupBridge?.sendSegments !== 'function') return { ok: false, message: 'QQ 还没连上，过一会儿再发' }
        await groupBridge.sendSegments(chat, [{ type: 'image', data: { file: 'base64://' + readFileSync(file).toString('base64') } }])
        if (chat.startsWith('group:')) groupSpoke(chat.slice('group:'.length), drawn ? '[图片]' : '[表情包]')
        if (drawn) status.doubao.sent += 1
        else status.memeSent += 1
        note({ session: String(exec?.agent?.session?.id ?? ''), [drawn ? 'doubaoSent' : 'memeSent']: file })
        writeStatus()
        return { ok: true, message: '已作为 QQ 图片发出。' }
      }
      status.memeSent += 1
      note({ session: String(exec?.agent?.session?.id ?? ''), memeSent: file })
      writeStatus()
      return { ok: true, message: '已作为 QQ 图片发出。回复正文只写普通文字，不要再写 [表情: …] 或贴路径。' }
    },
  }
  // 中途按了停的要抛出去，她才看得到发没发出去（和 im_send 一样）
  const sendPicture = memeAdapter.execute
  memeAdapter.execute = async (args, exec) => {
    const r = await sendPicture(args, exec)
    if (exec?.signal?.aborted) throw new DOMException(r.message, 'AbortError')
    return r
  }
  const addMemeAdapter = (agent) => {
    try {
      regTool(agent, memeAdapter)
      status.memeAdapters += 1
      note({ session: String(agent?.session?.id ?? ''), memeAdapter: true })
    } catch (err) {
      warn(`qqbot_send_file 适配注册失败：${err?.message ?? err}`)
    }
  }

