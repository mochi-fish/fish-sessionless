// 假的进程列表：把状态文件里的数组按 Get-CimInstance 那几个字段印出来。状态文件写 "fail" 就像 PowerShell 出错那样退出 1。
// node fake-procs.mjs <状态文件>
import { readFileSync } from 'node:fs'
let raw = '[]'
try { raw = readFileSync(process.argv[2], 'utf8') } catch { /* 空 */ }
if (raw.trim() === 'fail') process.exit(1)
const list = JSON.parse(raw)
process.stdout.write(JSON.stringify(list.map((p) => ({ ProcessId: p.pid, CommandLine: p.cmd, Created: p.created ?? new Date(Date.now() - 60_000).toISOString() }))))
