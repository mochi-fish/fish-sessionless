#!/usr/bin/env node
import { readAccount } from './account.mjs'
import { botApi, BotError } from './bot.mjs'
import { changeGroup } from './groups.mjs'

const [action, target] = process.argv.slice(2)
try {
  if (!['add', 'remove'].includes(action) || !target) throw new Error('用法 fish-telegram-group add @群名 或 fish-telegram-group remove 负数群ID')
  const account = readAccount()
  if (!account) throw new Error('请先运行 fish-telegram-pair')
  const ids = await changeGroup(botApi(account.token), account.bot, action, target)
  console.log('已启用的群', ids.join(', ') || '无')
} catch (error) {
  console.error(error instanceof BotError ? error.message : error.code || error instanceof SyntaxError ? '请检查本地配对和白名单配置' : error.message)
  process.exitCode = 1
}
