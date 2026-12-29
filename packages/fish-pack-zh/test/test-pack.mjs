// fish-pack-zh 的测试：拼出来的两份文件对不对、称呼能不能换、坏称呼会不会拒；若 dist/ 已构建则核对它与 texts/ 一致。
// 用法：node test/test-pack.mjs        （看 PASS / FAIL 行，有失败退 1）
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const PKG = resolve(HERE, '..')
const BUILD = join(PKG, 'build.mjs')
const T = mkdtempSync(join(tmpdir(), 'fish-pack-zh-test-'))

let pass = 0
let fail = 0
const check = (id, ok, what, detail = '') => {
  if (ok) pass += 1; else fail += 1
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id}) ${what}${detail ? ` (${detail})` : ''}`)
}
const build = (args) => spawnSync(process.execPath, [BUILD, ...args], { encoding: 'utf8' })
const load = (dir) => ({ pack: JSON.parse(readFileSync(join(dir, 'fish.json'), 'utf8')), block: JSON.parse(readFileSync(join(dir, 'compress-block.json'), 'utf8')), raw: readFileSync(join(dir, 'fish.json')), rawBlock: readFileSync(join(dir, 'compress-block.json')) })
const SEP = new RegExp('[' + String.fromCharCode(0x2028, 0x2029) + ']')

try {
  const a = join(T, 'a')
  let r = build(['--out', a])
  check('1', r.status === 0, '缺省称呼能拼出来', r.stderr.slice(0, 200))
  const A = load(a)
  check('2', JSON.stringify(Object.keys(A.pack)) === JSON.stringify(['name', 'version', 'description', 'prompts', 'promptSections', 'nudgeSections', 'toolPrompts']) && A.pack.name === 'fish' && A.pack.version === '0.4.3' && A.pack.version === JSON.parse(readFileSync(join(dirname(BUILD), 'package.json'), 'utf8')).version, '包的键和顺序、名字、版本 0.4.3，和 package.json 一致')
  check('2b', A.pack.toolPrompts.search_context.description.includes('UTC+9') && A.pack.toolPrompts.search_context.description.includes('在场读者') && typeof A.pack.toolPrompts.search_context.paramDescriptions?.around === 'string', '0.4.0 search_context 说明（UTC+9 日期抬头、在场读者过滤、around 参数）齐全')
  check('2c', A.pack.toolPrompts.decompress.description.includes('offset / limit') && A.pack.toolPrompts.decompress.description.includes('直接子块目录') && typeof A.pack.toolPrompts.decompress.paramDescriptions?.offset === 'string' && typeof A.pack.toolPrompts.decompress.paramDescriptions?.limit === 'string', '0.4.0 decompress 子块目录与 offset/limit 内联翻页说明齐全')
  check('2d', A.pack.prompts.howToCompressRules.includes('提醒、定时任务和托你办的事') && A.pack.prompts.tier2DistillRules.includes('办了（几点）') && A.pack.prompts.tier3CondenseRules.includes('写明办了没有') && A.pack.toolPrompts.compress.description.includes('先看它是什么时候的'), '0.4.1：提醒和定时任务写明办没办，摘要之间的原消息先看时间')
  check('2e', A.pack.prompts.compressPhilosophy.includes('你写的摘要就是你以后的记忆。') && A.pack.prompts.howToCompressRules.includes('专名与关键词') && !/context_(?:search|query|aggregate)/.test(JSON.stringify(A.pack)) && !/目录指针卡|检索路标|绝不会因为折过去/.test(JSON.stringify(A.pack)) && !A.pack.promptSections.summariesInContext.includes('先结合常驻状态卡'), '0.4.2：保留亲笔记忆底线、专名关键词留存、去固定步骤仪式、不点名未装的 context_* 工具、无过度承诺与翻译腔')
  // 2f：规则包谁都能装，旁边不一定有 dsh-fish 和桥。直接点名，模型就会去找不存在的工具。
  const named = [...JSON.stringify(A.pack).matchAll(/.{0,5}\b(?:her|qq|im)_[a-z_]+/g)].map((m) => m[0])
  check('2f', named.length === 2 && named.every((s) => s.startsWith('如果你有 ')), '0.4.3：点到 dsh-fish、桥的工具时，前面都写着「如果你有」', named.join(' | '))
  check('3', JSON.stringify(Object.keys(A.pack.nudgeSections)) === JSON.stringify(['t2Guidance', 't3Guidance', 'efficiencyNote', 'emergencyHeader']), 'nudgeSections 的四格')
  check('4', A.block.acknowledgePromptsRisk === true && A.block.promptPack === 'fish' && JSON.stringify(Object.keys(A.block.prompts)) === JSON.stringify(['compressPhilosophy', 'howToCompressRules', 'tier2DistillRules', 'tier3CondenseRules']) && JSON.stringify(A.pack.prompts) === JSON.stringify(A.block.prompts), 'compress 块与包内 prompts 四段完全一致')
  const phil = A.block.prompts.compressPhilosophy
  check('5', A.pack.nudgeSections.efficiencyNote.endsWith('\n\n' + phil) && A.pack.nudgeSections.emergencyHeader.endsWith('\n\n' + phil), '两个抬头末尾接的是 compressPhilosophy 原文')
  const all = JSON.stringify(A.pack) + JSON.stringify(A.block)
  check('6', all.includes('主人') && all.includes('维护助手') && !/\{\{(owner|maintainer)\}\}/.test(all), '缺省称呼换进去了，没有剩下的占位符')
  check('7', !/[他她]/.test(all) && !SEP.test(all), '没有「他」「她」，没有 U+2028 / U+2029')
  check('8', A.raw[0] !== 0xef && A.rawBlock[0] !== 0xef && !A.raw.includes(13) && !A.rawBlock.includes(13), '不带 BOM、没有 \\r')

  const b = join(T, 'b')
  r = build(['--out', b, '--owner', '阿明', '--maintainer', '小助手'])
  const B = load(b)
  const allB = JSON.stringify(B.pack) + JSON.stringify(B.block)
  check('9', r.status === 0 && allB.includes('阿明') && allB.includes('小助手') && !allB.includes('主人') && !allB.includes('维护助手'), '换称呼（阿明 / 小助手）：全换过去了')
  check('10', allB.split('阿明').length === all.split('主人').length, '换称呼：点名的处数不变', `${allB.split('阿明').length - 1} vs ${all.split('主人').length - 1}`)

  const b2 = join(T, 'b2')
  r = build(['--out', b2, '--owner', '兔'])
  const B2 = load(b2)
  const allB2 = JSON.stringify(B2.pack) + JSON.stringify(B2.block)
  check('10b', r.status === 0 && allB2.includes('兔') && !allB2.includes('主人') && allB2.split('兔').length === all.split('主人').length, '中性单字称呼（兔）：全换过去了且处数一致')

  const c = join(T, 'c')
  build(['--out', c])
  check('11', load(c).raw.equals(A.raw) && load(c).rawBlock.equals(A.rawBlock), '同样的输入拼两次，逐字节相同')

  for (const [id, args, what] of [
    ['12', ['--owner', '她'], '称呼里带「她」'],
    ['13', ['--owner', 'a b'], '称呼里带空白'],
    ['14', ['--owner', '一二三四五六七八九十一二三'], '称呼超过 12 个字'],
    ['15', ['--owner', '阿明', '--maintainer', '阿明'], '两个称呼一样'],
    ['16', ['--bogus'], '不认识的参数'],
    ['17', ['--owner'], '参数缺值'],
  ]) {
    const x = build([...args, '--out', join(T, 'bad-' + id)])
    check(id, x.status === 2, `${what} → 退 2`, String(x.status))
  }
  r = build(['--check'])
  check('18', r.status === 0, '--check 只检查、能过')

  // 若 dist/ 已在本地或 CI 里构建，核对它和当前 texts/ 拼出来的一致
  const distDir = join(PKG, 'dist')
  if (existsSync(join(distDir, 'fish.json')) && existsSync(join(distDir, 'compress-block.json'))) {
    check('19', load(distDir).raw.equals(A.raw) && load(distDir).rawBlock.equals(A.rawBlock), 'dist/ 和现在的 texts/ 拼出来的一致（改了正文要重新 node build.mjs）')
  } else {
    const shaTxt = readFileSync(join(a, 'sha256.txt'), 'utf8')
    check('19', shaTxt.includes('fish.json ') && shaTxt.includes('compress-block.json '), 'sha256.txt 清单齐全（dist/ 未预先生成时也能独立跑过）')
  }
} finally {
  try { rmSync(T, { recursive: true, force: true }) } catch { /* */ }
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
