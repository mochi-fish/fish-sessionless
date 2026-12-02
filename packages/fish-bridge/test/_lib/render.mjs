// 读桥源码的老用例（找某个字面量、抠一段代码出来单跑）用的：桥第 54 条起，主人的叫法、号码、她的名字、示例群号都是从身份配置取的表达式，
// 照字面找就对不上。这里按一份写死叫法的身份配置，把第 54 条后面那几种写法算成它们在运行时的值，再交给老断言：
//   ${OWNER()} / ${OWNER_FULL()} / ${SELF_NAME()} / ${EXAMPLE_GROUP()} / ${OWNER_ALT()} → 配置里的值（OWNER_ALT 是转义后的叫法）
//   ' + OWNER() + ' 这种拼接 → 直接拼进字符串；拼完只剩一段的 ('…') → '…'
//   lbDynRe(() => String.raw`…`, "f") → /…/f（写死叫法时 lbDynRe 就是 new RegExp(那段 String.raw, f)）
//   FISH_PRONOUNS 的函数写法 → 数组；OWNER_QQ / REACH_CHAT 从 LB_OWNER_QQ 来 → 配置里的号；没写 ledgerRoot 时 LB_LEDGER_ENV() → process.env
// 身份配置：FISH_IDENTITY_FILE（schema 2，test-bridge-suite.mjs 给的）；没有时认旧格式的 LOCAL_BRIDGE_IDENTITY（拿旧桥对照时用）。
// 没有第 54 条的源码原样返回。算不到的写法照原样留着（renderFish1.left 是还剩几处），抠出来单跑的那段里要是还有，import 时就报错。
import { readFileSync } from 'node:fs'

const MARKS = ['\n// ---- 54. 身份（这一只是谁', '\n// ---- 54. 身份（']

function readId () {
  const f2 = process.env.FISH_IDENTITY_FILE
  if (typeof f2 === 'string' && f2 !== '') {
    const j = JSON.parse(readFileSync(f2, 'utf8'))
    const label = j.owner?.displayName
    if (typeof label !== 'string' || label === '') throw new Error('renderFish1 只认写死叫法的配置（owner.displayName）')
    return {
      label,
      full: j.bridge?.ownerLabel?.fullName ?? label,
      self: j.companion?.name ?? '她',
      ex: j.bridge?.groups?.example ?? '10000',
      qq: String(j.owner?.ids?.qq?.[0] ?? ''),
      ledgerRoot: j.ledgerRoot,
    }
  }
  const f1 = process.env.LOCAL_BRIDGE_IDENTITY
  if (typeof f1 !== 'string' || f1 === '') throw new Error('renderFish1 要 FISH_IDENTITY_FILE（或旧格式的 LOCAL_BRIDGE_IDENTITY）')
  const j = JSON.parse(readFileSync(f1, 'utf8'))
  const label = j.owner?.label
  if (typeof label !== 'string' || label === '') throw new Error('renderFish1 只认写死叫法的配置（owner.label）')
  return { label, full: j.owner.fullName ?? label, self: j.self?.name ?? '她', ex: j.exampleGroup ?? '10000', qq: String(j.owner.qq), ledgerRoot: j.ledger?.root }
}

export function renderFish1 (src) {
  const mark = MARKS.find((m) => src.includes(m))
  if (mark === undefined) return src
  const at = src.indexOf(mark)
  const { label, full, self, ex, qq, ledgerRoot } = readId()
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const head = src.slice(0, at)
  let s = src.slice(at)
  // 第 54 条本体那一段不算（它自己定义这些函数），只算它后面的代码
  const bodyEnd = s.indexOf('\nconst ownerMarksOffMulti')
  if (bodyEnd < 0) return src
  const keep = s.slice(0, bodyEnd)
  s = s.slice(bodyEnd)
  // 1. 模板里的插值
  s = s.replaceAll('${OWNER_FULL()}', full).replaceAll('${OWNER()}', label).replaceAll('${SELF_NAME()}', self).replaceAll('${EXAMPLE_GROUP()}', ex).replaceAll('${OWNER_ALT()}', esc(label))
  // 2. 单引号拼接
  for (const [fn, v] of [['OWNER_FULL()', full], ['OWNER()', label], ['SELF_NAME()', self], ['EXAMPLE_GROUP()', ex]]) {
    s = s.replaceAll(`' + ${fn} + '`, v)
    s = s.replaceAll(`(${fn} + '`, `('${v}`)
    s = s.replaceAll(`' + ${fn})`, `${v}')`)
  }
  // 3. 拼完只剩一段的括号（只认值的位置：= : , ? + => || ?? return 后面一个空格，或者紧跟 ( [ ,；不碰 ?.('x') 这种调用）
  s = s.replace(/(?<=(?:[=:,?+]|=>|\|\||\?\?|return) |[([,])\('([^'\n\\]*)'\)/g, "'$1'")
  // 4. 带叫法的正则
  s = s.replace(/lbDynRe\(\(\) => String\.raw`([^`]*)`, ["']([a-z]*)["']\)/g, (_m, body, flags) => `/${body.replace(/(?<!\\)\//g, '\\/')}/${flags}`)
  // 5. 别的几样
  s = s.replace("const FISH_PRONOUNS = () => ['他', '她', 'TA', ...OWNER_LABELS()]", `const FISH_PRONOUNS = ['他', '她', 'TA', '${label}']`)
  s = s.replace('FISH_PRONOUNS().map(', 'FISH_PRONOUNS.map(')
  s = s.replace('const OWNER_QQ = LB_OWNER_QQ\n', `const OWNER_QQ = '${qq}'\n`)
  s = s.replace('const REACH_CHAT = `private:${LB_OWNER_QQ}`', `const REACH_CHAT = 'private:${qq}'`)
  // 证据账的根：配置里没写 ledgerRoot 时 LB_LEDGER_ENV() 就是 process.env
  if (ledgerRoot === undefined) s = s.replaceAll('{ env: LB_LEDGER_ENV(), selfFile', '{ env: process.env, selfFile')
  renderFish1.left = (s.match(/\b(?:OWNER|OWNER_FULL|OWNER_ALT|SELF_NAME|EXAMPLE_GROUP)\(\)|lbDynRe\(|LB_OWNER_QQ\b/g) ?? []).length
  return head + keep + s
}
renderFish1.left = 0
