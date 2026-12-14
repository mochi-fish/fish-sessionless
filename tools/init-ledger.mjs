// 仅供全新安装。永不接管、修补或覆盖现有目录。
import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { bridgeView, ledgerRootOf, loadIdentity } from '../packages/config/index.mjs'
import { pseudoId } from '../packages/ledger-core/ledger-core.mjs'

if (process.argv.length !== 3) {
  console.error('用法  node tools/init-ledger.mjs 身份文件的绝对路径')
  process.exit(1)
}
const identity = loadIdentity({ file: process.argv[2] })
const view = bridgeView(identity)
const { root } = ledgerRootOf(identity)
if (!view.ok || !identity.ledgerRoot || !root) {
  console.error('请核对身份文件、单个主人 QQ 和明确填写的 ledgerRoot，确认与 FISH_LEDGER_DIR 没有冲突。')
  process.exit(1)
}

const key = randomBytes(32)
const now = new Date()
const meta = {
  schema: 1, epoch: 1, createdAt: now.toISOString(), tzOffsetMin: -now.getTimezoneOffset(),
  owner: { qqPrivate: pseudoId(key, 'qq:private', view.ownerQq) }
}
try {
  mkdirSync(root, { mode: 0o700 })
  writeFileSync(join(root, 'salt'), key.toString('hex') + '\n', { mode: 0o400, flag: 'wx' })
  writeFileSync(join(root, 'meta.json'), JSON.stringify(meta) + '\n', { mode: 0o600, flag: 'wx' })
  console.log('已建立新账本。请一起备份 meta.json 与 salt，核对受众门后再开始收发。')
} catch (err) {
  console.error(err.code === 'EEXIST'
    ? '目标已存在，未覆盖。迁移请使用包含原 salt 的完整账本。'
    : '创建未完成，请核对上级目录、权限和已创建的文件。')
  process.exitCode = 1
}
