#!/usr/bin/env node
import { beginPair } from './pair.mjs'
import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { spawn } from 'node:child_process'
import { botApi, BotError } from './bot.mjs'
import { file, saveAccount } from './account.mjs'

async function readToken() {
  if (!process.stdin.isTTY) throw new Error('请在自己电脑的交互终端运行配对')
  const output = new Writable({ write(_chunk, _encoding, done) { done() } })
  const terminal = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 })
  terminal.on('SIGINT', () => process.exit(1))
  console.log('请用专门给这一只的机器人。配对需要读取它的待收消息。')
  process.stdout.write('粘贴 BotFather 给的 Token 后按回车，输入不会显示  ')
  try { return (await terminal.question('')).trim() }
  finally { terminal.close(); console.log() }
}

async function pair() {
  if (existsSync(file)) throw new Error('本机已配对。要更换机器人，请先按说明解除原来的配对。')
  const images = process.argv.includes('--images')
  if (images) console.log('已选随信看图。配对私聊的照片和贴纸画面会发给当前模型，宿主可能长期保存附件。')
  const token = await readToken()
  const call = botApi(token)
  const pairing = await beginPair(call)
  console.log('请在自己的 Telegram 里打开下面的链接，按「开始 / Start」。')
  console.log('链接只用一次，十分钟内有效。别转发或截图给别人。\n\n' + pairing.link + '\n')
  if (process.platform === 'win32') spawn('explorer.exe', [pairing.link], { windowsHide: true, stdio: 'ignore' }).on('error', () => console.log('请手动打开上方链接'))
  const account = await pairing.wait()
  saveAccount(token, { ...account, images })
  console.log('已配对 @' + pairing.username + '。只有刚才的私人账号能送入来信。')
  console.log('配对指令不会进入对话。启动或重连插件后，直接在这里和她聊天。')
}

try {
  await pair()
} catch (error) {
  if (error instanceof BotError && [401, 404].includes(error.code)) console.error('机器人 Token 无效，请用 BotFather 最新给出的 Token。')
  else if (error instanceof BotError && error.code === 409) console.error('另一个程序也在收这个机器人的消息。请先停止那个程序或换专用机器人。')
  else console.error(error instanceof Error && !error.code ? error.message : '配对失败，请检查本地权限与 Telegram 连接。')
  process.exitCode = 1
}
