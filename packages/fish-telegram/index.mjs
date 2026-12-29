import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { telegramTool } from './operations.mjs'
import { groupsFor, addressed } from './groups.mjs'
import { digest, previewOf, uploadSticker, forQQ } from './media.mjs'
import { BotError, TEXT_MAX, fromPrivate, splitText } from './bot.mjs'
import { save } from './account.mjs'
import { createControl, settingsHandler } from './settings.mjs'

export const name = 'fish-telegram'

const BRIDGE = '@mochi-fish/fish-bridge'
// 限流时一条最多一共等这么多秒。她这一轮停在这里等，别的聊天也得等她
const FLOOD_MAX = 60

/** 桥缺了什么：{ text, command }。桥在、或者看不出来，都是 undefined。
 * 不能发 mochi-fish/telegram 去问，那会真的把这条通道占住，所以只数有没有人在听 */
export function bridgeNeed(ctx) {
  let entry, profile
  try { if (ctx.events.dispatch('bail', ['mochi-fish/telegram']).length) return } catch { return }
  try { entry = [...ctx.get('loader').entries()].find(e => e.options.name === BRIDGE) } catch { /* 列表读不到就当没有这一条 */ }
  try { profile = ctx.get('profileContext')?.name } catch { /* 下面写占位的 */ }
  if (entry?.options.disabled) return { text: BRIDGE + ' 装了，但没有启用，Telegram 的消息送不进主会话。在 DSH 的插件管理里打开它。' }
  if (entry) return { text: BRIDGE + ' 装了，但没有跑起来，Telegram 的消息送不进主会话。看一下 DSH 启动时终端里的报错。' }
  return {
    text: '没装 ' + BRIDGE + '，或者装了没有加载。Telegram 的消息要靠它送进主会话，最低 0.2.12。0.3.0 起装上就自动加载，更早的要按它的说明在 profile 的 cordis.patch.yml 里手工加一行。先停下 DSH，装好再启动。',
    command: 'dsh plugin --profile ' + (profile || '<你的 profile>') + ' add ' + BRIDGE,
  }
}

function stickerLabel(sticker) {
  const kind = sticker.is_video ? 'WebM' : sticker.is_animated ? 'TGS' : 'WebP'
  const key = 'tg-sticker-' + digest(sticker.file_unique_id).slice(0, 16)
  return { key, text: '〔Telegram ' + kind + ' 贴纸 ' + (sticker.emoji || '') + ' · ' + key + '〕' }
}

function photo(m) {
  return m?.photo || /^image\/(jpeg|png|webp)$/.test(m?.document?.mime_type)
}

function person(user) {
  return [user?.first_name, user?.last_name].filter(Boolean).join(' ').replace(/[\r\n]/g, ' ')
}

export function replyContext(message, owner, bot) {
  const result = { id: message.message_id }
  const r = message.reply_to_message ?? message.external_reply
  const selection = message.quote?.text
  if (!r && !selection) return result
  const origin = r?.forward_origin ?? r?.origin
  const author = r?.sender_chat?.title || (origin
    ? person(origin.sender_user) || origin.sender_user_name || origin.chat?.title || '来源未公开'
    : r?.from?.id === bot ? '你' : r?.from?.id === owner ? '主人' : person(r?.from) || '未知作者')
  const ref = r?.message_id ? ' · 编号 ' + r.message_id : ''
  const label = message.external_reply ? '外部引用' : origin ? '引用转发' : '引用'
  const body = selection || r?.text || r?.caption
  const attachment = r?.sticker ? stickerLabel(r.sticker).text : photo(r) ? '〔照片〕' : r?.animation ? '〔动画〕' : r?.voice ? '〔语音〕' : r?.document ? '〔文件〕' : ''
  const quoted = [attachment, body].filter(Boolean).join(' ') || '（Telegram 未提供原文）'
  result.quote = '〔' + label + (selection ? '片段' : '') + ' · ' + author + ref + '〕\n> ' + quoted.replace(/\r?\n/g, '\n> ')
  result.foreign = !!(message.external_reply || origin || r?.sender_chat || (r?.from?.id !== owner && r?.from?.id !== bot))
  return result
}

// 相册逐张送来，只有一张带点名。同一个人在同一个群发的同一组算一次。
function albumOf(m) {
  return m?.media_group_id && m.from?.id ? [m.chat.id, m.from.id, m.media_group_id].join(':') : undefined
}

function destination(chat) {
  return String(chat).replace(/^private:([1-9]\d*)$/, '$1')
}

export function incoming(message, owner, groups = [], me, albums, guests = []) {
  if (!message || message.sender_business_bot || message.business_connection_id) return
  if (message.chat?.type === 'group' || message.chat?.type === 'supergroup') {
    if (!groups.includes(message.chat.id) || message.from?.is_bot || message.sender_chat ||
        !message.from?.id || !(addressed(message, me) || albums?.has(albumOf(message)))) return
    const who = person(message.from)
    const topic = message.is_topic_message && message.message_thread_id ? ':' + message.message_thread_id : ''
    const group = { chat: String(message.chat.id) + topic, speakerId: 'telegram:' + message.from.id, speakerName: who }
    const body = message.text || message.caption || ''
    const label = message.sticker ? stickerLabel(message.sticker).text : photo(message) ? '〔照片〕' : ''
    if (!body && !label) return
    return { group, text: who + '（' + group.speakerId + '） ' + label + body }
  }
  if (!fromPrivate(message) || (message.from.id !== owner && !guests.includes(message.from.id))) return
  if (message.sticker) return stickerLabel(message.sticker)
  if (message.forward_origin || message.via_bot) return
  if (photo(message)) return { text: ['〔Telegram 照片〕', message.caption].filter(Boolean).join('\n') }
  if (message.text && !/^\/start(?:@\w+)?(?:\s|$)/i.test(message.text)) return { text: message.text }
}

export async function listen(account, call, bind, signal, dir, report) {
  let { owner, offset, bot } = account
  const state = { received: 0, sent: 0, ignored: 0, failed: 0 }
  let step = []
  const status = (...next) => {
    if (signal.aborted) return
    if (next.length) step = next // 不带参数：收信走到哪一步没变，只写新的计数
    const data = { ...state, phase: step[0], code: step[1], at: Date.now() }
    save(join(dir, 'status.json'), data)
    report?.(data)
  }
  const cursor = join(dir, 'cursor.json')
  const stickers = join(dir, 'stickers.json')
  status('connecting')
  let me
  while (!signal.aborted) {
    try {
      me = await call('getMe', {}, signal)
      break
    } catch (err) {
      if (err.code && err.code !== 429 && err.code < 500) throw err
      status('reconnecting', err.code)
      await delay((err.wait || 5) * 1000, undefined, { signal })
    }
  }
  if (signal.aborted) return
  if (!me.is_bot || me.id !== bot) return status('wrong-bot')
  account.username = me.username
  if (existsSync(cursor)) {
    const last = JSON.parse(readFileSync(cursor, 'utf8'))
    if (last.bot === bot) offset = Math.max(offset, last.offset)
  }
  const saved = existsSync(stickers) ? JSON.parse(readFileSync(stickers, 'utf8')) : {}
  const refs = saved.bot === bot && saved.owner === owner ? saved.refs : {}
  if (signal.aborted) return
  const peerOf = chat => destination(chat).split(':')[0].replace(/^owner$/, owner)
  // 同一个聊天一件发完再发下一件：限流要等、长的要分几条，后来的不能插到中间。别的聊天各排各的
  const lanes = new Map()
  async function turn(chat) {
    const key = peerOf(chat)
    const before = lanes.get(key)
    let done
    const mine = new Promise(r => { done = r })
    lanes.set(key, mine)
    await before
    return () => {
      if (lanes.get(key) === mine) lanes.delete(key)
      done()
    }
  }
  // 429 是明确没收下，等够了再发同一条。5xx 和断线说不准到没到，不重发。stop 是主人按了停：不再等，也不再发
  // 没发成的都记下来给设置页：几次，最后一次是哪个聊天、是没收下还是说不准（unsure）
  async function post(chat, method, body, { stop, landed = () => true } = {}) {
    let left = FLOOD_MAX
    try {
      for (;;) {
        if (stop?.aborted) throw new BotError(498)
        const off = signal.aborted
        try {
          const result = await call(method, body, signal)
          if (!landed(result)) throw new BotError()
          return result
        } catch (err) {
          if (off) throw new BotError(499) // 断开以后才轮到它，根本没出门
          const wait = err.code === 429 ? err.wait > 0 ? err.wait : 5 : Infinity
          if (wait > left) throw err
          left -= wait
          await delay(wait * 1000, undefined, { signal: stop ? AbortSignal.any([signal, stop]) : signal }).catch(() => { throw err })
        }
      }
    } catch (err) {
      state.failed++
      state.lastFailure = { at: Date.now(), chat: peerOf(chat) === String(owner) ? 'owner' : String(chat ?? ''), unsure: !(err.code < 500), code: err.code, text: err.message }
      status()
      throw err
    }
  }
  async function send(chat, method, params, stop) {
    const match = /^(owner|-?[1-9]\d*|@[a-zA-Z0-9_]+)(?::([1-9]\d*))?$/.exec(destination(chat))
    if (!match) throw new BotError(400)
    const target = match[1] === 'owner' ? owner : match[1].startsWith('@') ? match[1] : Number(match[1])
    const named = typeof target === 'string'
    if (!named && !Number.isSafeInteger(target)) throw new BotError(400)
    let body = { chat_id: target, ...params }
    if (match[2]) body.message_thread_id = Number(match[2])
    if (params.sticker instanceof File) {
      body = new FormData()
      body.set('chat_id', String(target))
      if (match[2]) body.set('message_thread_id', match[2])
      body.set('sticker', params.sticker)
    }
    const result = await post(chat, method, body, { stop, landed: r => r?.message_id > 0 && r.chat && (named || r.chat.id === target) })
    state.sent++
    status('listening')
    return [String(result.message_id)]
  }
  async function visual(m, images) {
    const sticker = m.sticker
    if (!sticker && !photo(m)) return {}
    const picture = images ? await previewOf(m, call.download, signal) : undefined
    if (signal.aborted) return {}
    state.preview = picture?.preview ?? 'none'
    if (sticker) {
      refs[stickerLabel(sticker).key] = sticker.file_id
      if (picture && picture.preview !== 'thumbnail') refs[digest(picture.data)] = sticker.file_id
      save(stickers, { bot, owner, refs })
    }
    const hint = !picture ? '（未附画面）'
      : picture.preview === 'frames' ? '（动画四帧，按左上、右上、左下、右下看）'
      : picture.preview === 'thumbnail' ? '（仅缩略图）' : ''
    return { picture, hint }
  }
  const bridge = bind({
    // Telegram 的编号只在一个聊天里唯一。同一群的各话题共用这套编号。
    messageKey: (chat, id) => digest(bot + ':' + peerOf(chat) + ':' + id),
    tool: account.operations ? telegramTool(call, owner, dir, signal, (chat, id) => bridge.recalled?.(chat, id), { post, turn }) : undefined,
    split: text => splitText(text),
    turn,
    // 一次一条。长的由桥先 split，占住 turn 再一条条发，发到第几条它记得住
    send(chat, text, { replyTo, signal: stop } = {}) {
      if (text.length > TEXT_MAX) throw new BotError(400)
      if (replyTo && (!/^[1-9]\d*$/.test(replyTo) || !Number.isSafeInteger(Number(replyTo)))) throw new BotError(400)
      return send(chat, 'sendMessage', replyTo ? { text, reply_parameters: { message_id: Number(replyTo) } } : { text }, stop)
    },
    async sticker(chat, key, data, ext, stop) {
      const id = refs[data ? digest(data) : key]
      if (!id && !data) throw new BotError(400)
      const sticker = id || await uploadSticker(data, ext, signal)
      const done = await turn(chat)
      try { return await send(chat, 'sendSticker', { sticker }, stop) } finally { done() }
    },
    async forQQ(key) {
      if (!Object.hasOwn(refs, key)) throw new BotError(400)
      const bytes = await call.download({ file_id: refs[key] }, signal)
      return forQQ(bytes, signal)
    },
  })
  if (!bridge) return status('bridge-missing')
  if (!bridge.receiveGuest) state.guests = false // 0.2.11 和更早的桥收不了访客的私聊
  const albums = new Set()
  try {
    while (!signal.aborted) {
      if (bridge.gone?.()) return status('bridge-missing') // 桥关了、卸了。再起来的那份会喊一声，那时重新接
      if (!bridge.ready()) {
        status('waiting-for-session')
        await delay(2000, undefined, { signal })
        continue
      }
      status('listening')
      let updates
      try {
        updates = await call('getUpdates', { offset, timeout: 20, allowed_updates: ['message'] }, signal)
      } catch (err) {
        if (signal.aborted) break
        if ([401, 404, 409].includes(err.code)) return status('poll-stopped', err.code)
        status('reconnecting', err.code)
        await delay((err.wait || 5) * 1000, undefined, { signal })
        continue
      }
      if (!updates.length) continue
      const groups = groupsFor(dir, bot)
      // 点名可能写在后面的图上，先把这一批看一遍
      for (const { message } of updates) {
        const album = albumOf(message)
        if (album && groups.includes(message.chat.id) && addressed(message, me)) albums.add(album)
      }
      for (const old of albums) {
        if (albums.size <= 50) break
        albums.delete(old)
      }
      for (const update of updates) {
        if (signal.aborted) break
        if (update.update_id < offset) continue
        const guests = bridge.receiveGuest ? account.guests : undefined
        const item = incoming(update.message, owner, groups, me, albums, guests)
        if (item) {
          const m = update.message
          const context = replyContext(m, owner, bot)
          // 原文取自这一条消息。贴纸说明、姓名、引用与看图提示只用于本轮呈现。
          if (!m.forward_origin && !m.via_bot && (m.text || m.caption)) context.original = m.text || m.caption
          if (item.group && m.from.id === owner && !m.forward_origin && !m.via_bot && !context.foreign) context.pairedSender = true
          const guest = !item.group && m.from.id !== owner
          const images = item.group ? account.groupImages : !guest && account.images
          const current = await visual(m, images)
          if (current.hint) item.text += current.hint
          if (m.reply_to_message) {
            const quoted = await visual(m.reply_to_message, images)
            context.picture = quoted.picture
            if (quoted.hint) context.quote += quoted.hint
          }
          if (signal.aborted) break
          const delivered = guest
            ? await bridge.receiveGuest(item.text, String(m.from.id), person(m.from), context)
            : await bridge.receive(item.text, current.picture, item.group, context)
          if (!delivered) {
            if (bridge.gone?.()) break // 编号没往前记，这一条留给下一份桥
            status('waiting-for-session')
            await delay(2000, undefined, { signal })
            break
          }
          state.received++
          if (context.quote) state.quotes = (state.quotes ?? 0) + 1
          if (current.picture || context.picture) state.withPicture = (state.withPicture ?? 0) + 1
          if (item.group) state.groupReceived = (state.groupReceived ?? 0) + 1
        } else {
          state.ignored++
          const m = update.message
          if (groups.includes(m?.chat?.id)) state.filtered = 'ambient'
          else if (!fromPrivate(m) || (m.from.id !== owner && !guests?.includes(m.from.id))) state.filtered = 'outside'
          else if (/^\/start/.test(m.text)) state.filtered = 'pairing'
          else if (m.forward_origin || m.via_bot) state.filtered = 'relay'
          else state.filtered = 'unsupported'
        }
        offset = update.update_id + 1
        save(cursor, { bot, offset })
        status('listening')
      }
    }
  } finally {
    bridge.close()
  }
}

export function apply(ctx) {
  // 同一件事只说一次。DSH 0.4 的 ctx.logger 只存在内存里，所以终端上也写一份
  const said = new Set()
  function warn(text) {
    if (said.has(text)) return
    said.add(text)
    const line = '[fish-telegram] ' + text
    try { ctx.logger?.warn?.(line) } catch { /* 日志坏了不耽误收信 */ }
    try { console.warn(line) } catch { /* 终端没了也一样 */ }
  }
  // 桥可能比这里起得晚，过一会儿再看。宿主里定时器抛错会让整个 DSH 退出，所以包住
  let timer
  function checkLater() {
    clearTimeout(timer)
    timer = setTimeout(() => {
      try {
        const need = bridgeNeed(ctx)
        if (need) warn(need.text + (need.command ? ' ' + need.command : ''))
        else if (control.state().status.phase === 'bridge-missing') warn('fish-bridge 在跑，但没有让 Telegram 接进来，现在收不了信。看看它的单会话路由是不是关了，或者另有一个 fish-telegram 已经接上。')
      } catch (err) { warn('没查成桥在不在：' + (err?.message ?? err)) }
    }, 3000)
    timer.unref?.()
  }
  const control = createControl(listen, adapter => {
    const bridge = ctx.bail('mochi-fish/telegram', adapter)
    if (!bridge) checkLater()
    return bridge
  }, () => bridgeNeed(ctx))
  // 桥每次起来都喊一声：起得比这里晚、关掉再打开、改了配置重挂
  ctx.on('mochi-fish/telegram-ready', () => control.rebind())
  ctx.effect(() => {
    checkLater()
    control.start()
    return () => { clearTimeout(timer); return control.close() }
  }, 'fish-telegram.receive')
  ctx.inject(['webServer'], inner => {
    inner.effect(() => inner.webServer.register({
      kind: 'prefix', path: '/api/fish-telegram', auth: 'required', handler: settingsHandler(inner, control),
    }))
  })
}
