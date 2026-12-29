#!/usr/bin/env node
// 建一本新账本（npm 装的叫 fish-ledger-init）。只管全新安装：永不接管、修补或覆盖现有目录。
import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'

/** 依赖按包名载；仓库里没有 node_modules，按包名找不到时用旁边那个目录的 */
async function dep (name, near) {
  try {
    return await import(name)
  } catch (err) {
    if (err?.code !== 'ERR_MODULE_NOT_FOUND') throw err
    return import(new URL(near, import.meta.url).href)
  }
}
const stop = (...lines) => {
  console.error(lines.join('\n'))
  process.exit(1)
}

if (process.argv.length !== 3) {
  stop('用法  fish-ledger-init "身份文件的路径"', '身份文件里要写 ledgerRoot（账本放哪）。写法见 https://github.com/mochi-fish/fish-sessionless/blob/main/packages/config/SCHEMA.md')
}
const { bridgeView, ledgerRootOf, loadIdentity } = await dep('@mochi-fish/config', '../config/index.mjs')
const { pseudoId } = await dep('@mochi-fish/ledger-core', '../ledger-core/ledger-core.mjs')

const given = process.argv[2]
const file = isAbsolute(given) || given.startsWith('~') ? given : resolve(given)
const identity = loadIdentity({ file })
if (!identity.ok) {
  if (identity.why === 'invalid') stop('身份文件里有几处写得不对，改好再来：', ...identity.problems.map(p => '  ' + p))
  stop({
    'not-json': '身份文件不是合格的 JSON，看看有没有多的逗号、少的引号。',
    'not-utf8': '身份文件不是 UTF-8 编码，用编辑器另存成 UTF-8 再来。',
    'too-large': '身份文件太大了（上限 64 KiB），是不是指错了文件。',
  }[identity.why] ?? '读不到身份文件，看看路径对不对、有没有权限读。')
}
if (identity.ledgerRoot === null) stop('身份文件里没写 ledgerRoot，不知道账本放哪。加一行再来，比如 "ledgerRoot": "~/.dsh-fish-ledger"')
const { root, why } = ledgerRootOf(identity)
if (root === null) {
  stop(why === 'conflict'
    ? '环境变量 FISH_LEDGER_DIR 和身份文件里的 ledgerRoot 指的不是同一个目录。留一个，或者改成一样的。'
    : '定不下账本放哪（' + why + '）。')
}

const ownerQq = bridgeView(identity).ownerQq // '0' = 身份里没有主人的 QQ 号
const key = randomBytes(32)
const now = new Date()
const meta = {
  schema: 1, epoch: 1, createdAt: now.toISOString(), tzOffsetMin: 0 - now.getTimezoneOffset(),
  owner: { qqPrivate: ownerQq === '0' ? null : pseudoId(key, 'qq:private', ownerQq) }
}
let made = false
try {
  mkdirSync(root, { mode: 0o700 })
  made = true
  writeFileSync(join(root, 'salt'), key.toString('hex') + '\n', { mode: 0o400, flag: 'wx' })
  writeFileSync(join(root, 'meta.json'), JSON.stringify(meta) + '\n', { mode: 0o600, flag: 'wx' })
} catch (err) {
  const code = err?.code ?? '未知错误'
  if (made) stop('账本目录建好了，里面的文件没写成（' + code + '）。查一下磁盘和权限，删掉刚建的这个目录再跑一次：', '  ' + root)
  stop({
    EEXIST: '目标已存在，未覆盖。要接着用旧账本，把包含原 salt 的整个目录搬回来就行，不用跑这个；要另开一本，在 ledgerRoot 换一个还不存在的目录。',
    ENOENT: '上级目录不存在，先把它建好：\n  ' + dirname(root),
  }[code] ?? '建不了账本目录（' + code + '）。查一下上级目录的权限：\n  ' + dirname(root))
}
console.log('已建立新账本：' + root)
if (ownerQq === '0') console.log('身份里没有主人的 QQ 号，账本照没有 QQ 建的。打算接 QQ 的，现在就把号写进身份文件，删掉这个目录重建一本；记过账以后再加号，两边会对不上。')
console.log('请把 meta.json 和 salt 一起备份，核对受众门后再开始收发。重启 DSH 后开始记账。')
