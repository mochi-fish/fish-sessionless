import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { directory, save } from './account.mjs'

export function groupList(dir, bot) {
  const path = join(dir, 'groups.json')
  if (existsSync(path)) {
    const saved = JSON.parse(readFileSync(path, 'utf8'))
    if (saved.bot === bot) return { ids: saved.ids, names: saved.names ?? {} }
  }
  return { ids: [], names: {} }
}

export function groupsFor(dir, bot) {
  return groupList(dir, bot).ids
}

export function groupTarget(value) {
  const s = String(value).trim().replace(/^(?:https?:\/\/)?t\.me\/([a-zA-Z0-9_]+)\/?$/i, '@$1')
  if (/^@[a-zA-Z0-9_]+$/.test(s)) return s
  if (/^-?[1-9]\d*$/.test(s) && Number.isSafeInteger(Number(s))) {
    const id = Number(s)
    return id > 0 ? -1000000000000 - id : id
  }
  throw new Error('请填公开群链接、@群名、Bot API 负数群 ID 或超级群 Peer ID。')
}

export async function changeGroup(call, bot, action, target, dir = directory) {
  const { ids, names } = groupList(dir, bot)
  if (action === 'add') {
    const group = await call('getChat', { chat_id: groupTarget(target) })
    if (!['group', 'supergroup'].includes(group.type) || !(group.id < 0)) throw new Error('请指定群组或超级群组')
    const member = await call('getChatMember', { chat_id: group.id, user_id: bot })
    if (!['member', 'administrator', 'creator'].includes(member.status)) throw new Error('请先把机器人加入该群')
    if (!ids.includes(group.id)) ids.push(group.id)
    names[group.id] = { title: group.title, forum: group.is_forum === true }
  } else {
    const i = ids.indexOf(Number(target))
    if (i < 0) throw new Error('这个群 ID 不在白名单内')
    delete names[ids[i]]
    ids.splice(i, 1)
  }
  const path = join(dir, 'groups.json')
  save(path, { bot, ids, names })
  return ids
}

export function addressed(message, me) {
  if (message.reply_to_message?.from?.id === me.id && !message.external_reply && !message.reply_to_message.forum_topic_created) return true
  const text = message.text ?? message.caption ?? ''
  return (message.entities ?? message.caption_entities ?? []).some(entity => {
    if (entity.type === 'text_mention') return entity.user?.id === me.id
    if (!me.username) return false
    const name = '@' + me.username.toLowerCase()
    const token = text.slice(entity.offset, entity.offset + entity.length).toLowerCase()
    return entity.type === 'mention' && token === name ||
      entity.type === 'bot_command' && token.endsWith(name)
  })
}
