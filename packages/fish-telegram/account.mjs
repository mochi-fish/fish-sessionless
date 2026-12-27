import { homedir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs'

export const directory = join(homedir(), '.dsh-fish-telegram')
export const file = join(directory, 'account.json')

function windowsSecret(data, write) {
  const method = write ? 'Protect' : 'Unprotect'
  const input = write ? Buffer.from(data).toString('base64') : data
  const code = `$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$data = [Convert]::FromBase64String([Console]::In.ReadToEnd())
$bytes = [Security.Cryptography.ProtectedData]::${method}($data, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
[Console]::Out.Write([Convert]::ToBase64String($bytes))`
  const shell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const result = spawnSync(shell, ['-NoProfile', '-NonInteractive', '-Command', code], {
    input, encoding: 'utf8', windowsHide: true, timeout: 15000,
  })
  if (result.status !== 0 || !result.stdout) throw new Error('无法使用当前 Windows 用户的凭据保护')
  return write ? result.stdout : Buffer.from(result.stdout, 'base64').toString()
}

export function save(path, value) {
  writeFileSync(path + '.tmp', JSON.stringify(value), { mode: 0o600 })
  renameSync(path + '.tmp', path)
}

export function saveAccount(token, account) {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const auth = process.platform === 'win32' ? { dpapi: windowsSecret(token, true) } : { token }
  writeFileSync(file, JSON.stringify({ ...account, ...auth }), { mode: 0o600, flag: 'wx' })
}

export function readAccount() {
  if (!existsSync(file)) return
  const { dpapi, token, owner, bot, offset, username, guests = [], images, groupImages, operations, paused } = JSON.parse(readFileSync(file, 'utf8'))
  if (![owner, bot, offset].every(n => Number.isSafeInteger(n) && n > 0)) throw new Error('配对记录不完整')
  return {
    owner, bot, offset, username, guests, images: images === true, groupImages: groupImages === true,
    operations: operations === true, paused: paused === true,
    token: process.platform === 'win32' ? windowsSecret(dpapi, false) : token,
  }
}

export function updateOptions(options) {
  const account = JSON.parse(readFileSync(file, 'utf8'))
  save(file, { ...account, ...options })
}

export function setGuest(account, target, enabled) {
  const id = Number(target)
  if (!Number.isSafeInteger(id) || id <= 0 || String(id) !== target) throw new Error('请填写 Telegram 用户的正整数 ID。')
  if (id === account.owner || id === account.bot) throw new Error('主人和机器人不能作为访客添加。')
  const guests = new Set(account.guests)
  if (enabled) guests.add(id)
  else guests.delete(id)
  const list = [...guests]
  updateOptions({ guests: list })
  account.guests = list
}

export function forgetAccount() {
  for (const name of ['cursor.json', 'stickers.json', 'groups.json', 'status.json', 'account.json']) {
    rmSync(join(directory, name), { force: true })
  }
}
