import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { GROUP, done, mount, ok, scratch } from './_harness.mjs'

const tmp = scratch('group-inbox')
const home = join(tmp, 'fish', 'home')
const bridge = join(tmp, 'bridge')
mkdirSync(home, { recursive: true })
mkdirSync(bridge)
writeFileSync(join(bridge, 'local-bridge.group-inbox.on.json'), '{"on":true}')
const rules = [
  '（说明）', '## 送信', '时间：21:00', '（晚上收信）',
  `## 群 ${GROUP}`, '词：纸飞机', '(备注)', '错误字段',
].join('\n')
writeFileSync(join(home, '群信箱.md'), rules)
// 升级前已读过这份规则，旧回执里还有误报。
const prevSha = createHash('sha256').update(rules).digest('hex')
writeFileSync(join(bridge, 'local-bridge.group-inbox.json'), JSON.stringify({ v: 1, prevSha, prevText: rules }))
const receipt = join(home, '群信箱-桥读到的.md')
writeFileSync(receipt, '旧回执')

const m = await mount({ tmp })
const { groupInbox } = await m.readStatus()
ok(groupInbox.words === 1 && groupInbox.unknownLines === 1, '保留有效词，跳过全角和半角括号备注')
ok(readFileSync(receipt, 'utf8').includes('第 8 行') && !m.exists(join(home, '群信箱-以前的.md')),
  '启动时刷新旧回执，保留原始行号，规则没变就不重复归档')
done(tmp)
