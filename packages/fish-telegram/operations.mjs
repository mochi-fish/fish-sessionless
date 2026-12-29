import { openAsBlob, mkdirSync } from 'node:fs'
import { realpath, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { BotError, CAPTION_MAX, splitText } from './bot.mjs'

const reception = new Set(['getupdates', 'setwebhook', 'deletewebhook', 'logout', 'close'])

/** post、turn 由收信那边给：限流等一等、没发成记一笔、同一个聊天排队 */
export function telegramTool(call, owner, dir, signal, recalled, { post = (_chat, method, body) => call(method, body, signal), turn = async () => () => {} } = {}) {
  const files = join(dir, 'files')
  mkdirSync(files, { recursive: true, mode: 0o700 })
  return {
    name: 'telegram',
    description: '调用自己的 Telegram Bot API。method 填方法名，params 填原始参数，支持 chat_id="owner"。查询、表态、编辑、管理、媒体等都用这个，普通说话用 im_send。删本条用来信的这条编号，无需 getUpdates。填 help 看文件用法和权限。无需 Token。',
    parameters: {
      type: 'object', required: ['method'],
      properties: {
        method: { type: 'string', description: '如 getMe、setMessageReaction、editMessageText、sendPoll、getChatMember' },
        params: { type: 'object', additionalProperties: true },
        files: { type: 'object', additionalProperties: { type: 'string' }, description: '上传字段对应交换目录内的文件名，可配 attach://字段' },
        takeover: { type: 'boolean', description: '仅在有意接管或中断当前收信时设 true' },
      },
    },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, message: { type: 'string' } } },
      render: (_args, result) => [{ type: 'text', text: result.message }],
    },
    async execute(args, { trusted, single, ownerPostId, signal: stop }) {
      const method = args?.method
      const fail = message => ({ ok: false, message })
      if (typeof method !== 'string' || !/^[a-zA-Z][a-zA-Z0-9]*$/.test(method)) return fail('method 只填 Bot API 方法名，不填网址。')
      const name = method.toLowerCase()
      let params = { ...args.params }
      const uploads = Object.entries(args.files ?? {})
      const here = single?.match(/^telegram:(-[1-9]\d*)(?::\d+)?$/)?.[1]
      if (name === 'help') return { ok: true, message: [
        'https://core.telegram.org/bots/api 里的方法和参数可直接用。chat_id 填原始 ID 或 owner，群话题用 message_thread_id。',
        '群里可以用 setMessageReaction 表态、sendChatAction 表示输入。配对本人在群里要求删本条时，用 deleteMessage 和这条编号。发消息和表情可跨渠道。',
        ...(trusted ? [
          '文件交换目录 ' + files + '。files 填 {"photo":"a.jpg"}。相册在 params.media 内写 attach://a，在 files 填 {"a":"a.jpg"}。',
          '下载用 downloadFile，params 填 file_id。getUpdates、setWebhook、deleteWebhook、logOut、close 会影响收信，确定要操作才传 takeover=true。',
        ] : ['完整操作留给自己的回合和本人私聊。']),
      ].join('\n') }
      if (!trusted) {
        const remove = name === 'deletemessage' && ownerPostId > 0 && String(params.message_id) === String(ownerPostId)
        if (uploads.length || !here || String(params.chat_id) !== here || params.business_connection_id != null ||
            !(remove || name === 'setmessagereaction' || name === 'sendchataction')) {
          return fail('这轮只可在当前群表态、显示输入状态，或删除配对本人这次发来的消息。发消息和表情仍用 im_send 和 send_meme。')
        }
      }
      if (reception.has(name) && args.takeover !== true) return fail('这个操作可能中断或取走当前收信。确实要接管时传 takeover=true。')
      if (params.chat_id === 'owner') params.chat_id = owner
      if (params.from_chat_id === 'owner') params.from_chat_id = owner
      if (signal.aborted) return fail('Telegram 已断开。')
      // 说明超过 1024 会连文件一起被拒。放得下的那段跟着文件，剩下的接着当普通消息发。带格式的数不准，原样交给 Telegram
      const more = []
      const fit = x => {
        if (typeof x?.caption !== 'string' || x.parse_mode || x.caption_entities) return x
        const [caption, ...rest] = splitText(x.caption, CAPTION_MAX)
        more.push(...rest)
        return { ...x, caption }
      }
      const posts = /^(?:send(?!chataction$)|copymessages?$|forwardmessages?$)/.test(name)
      if (posts) params = { ...fit(params), ...(Array.isArray(params.media) ? { media: params.media.map(fit) } : {}) }
      const sent = []
      let done
      try {
        if (name === 'downloadfile') {
          const data = await call.download({ file_id: params.file_id }, signal, 20 * 1024 * 1024)
          const path = join(files, randomUUID() + '.bin')
          await writeFile(path, data, { flag: 'wx', mode: 0o600 })
          return { ok: true, message: JSON.stringify({ path, bytes: data.length }) }
        }
        let body = params
        if (uploads.length) {
          body = new FormData()
          for (const [k, v] of Object.entries(params)) body.set(k, typeof v === 'string' ? v : JSON.stringify(v))
          const root = await realpath(files)
          for (const [field, file] of uploads) {
            if (!/^[\w-]+$/.test(field) || typeof file !== 'string' || !file || /[\\/:]/.test(file) || file === '.' || file === '..') {
              return fail('只能上传交换目录里的文件，请填文件名。')
            }
            const path = await realpath(join(root, file))
            const info = await stat(path)
            if (dirname(path) !== root || !info.isFile() || info.nlink !== 1 || info.size > 50 * 1024 * 1024) return fail('文件不在交换目录内或超过 50 MB。')
            body.set(field, await openAsBlob(path), basename(path))
          }
        }
        if (posts) done = await turn(String(params.chat_id))
        const result = await (posts ? post(params.chat_id, method, body, { stop }) : call(method, body, signal))
        if (more.length) {
          sent.push(result)
          const same = Object.fromEntries(['chat_id', 'message_thread_id', 'business_connection_id', 'disable_notification', 'protect_content']
            .filter(k => params[k] !== undefined).map(k => [k, params[k]]))
          for (const text of more) sent.push(await post(params.chat_id, 'sendMessage', { ...same, text }, { stop }))
        }
        if (name === 'deletemessage' && result === true && !uploads.length && params.business_connection_id == null) {
          recalled?.(params.chat_id, params.message_id)
        }
        return { ok: true, message: (more.length ? `说明太长，后面的接着发了 ${more.length} 条。` : '') +
          JSON.stringify(more.length ? sent : result).replace(/\d+:[\w-]{25,}/g, '[Token 已隐藏]') }
      } catch (err) {
        if (!(err instanceof BotError)) return fail('请检查文件名和交换目录。')
        const next = more[sent.length - 1]?.replace(/\s+/g, ' ')
        const got = next ? `说明太长，要分成 ${more.length + 1} 条，前 ${sent.length} 条已经发出（第一条带着文件），停在了从「${[...next].slice(0, 20).join('')}」开始的下一条：` : ''
        return fail(got + (err.code < 500 ? err.message : '无法确认结果，请先核实再决定是否重试。'))
      } finally { done?.() }
    },
  }
}
