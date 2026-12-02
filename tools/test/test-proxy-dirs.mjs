// tools/proxy-dirs.mjs 的测试：压缩代理（trillion-context，billion-context 的 fork）新旧两个目录名怎么挑。
// 只在 os.tmpdir() 下面自己 mkdtemp 的目录里动；家目录、XDG_* 都用参数传进去，不读本机的。
// 用法：node tools/test/test-proxy-dirs.mjs        （看 PASS / FAIL 行，有失败退 1）
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chooseProxyDir, proxyConfigDir, proxyConfigFile, proxyLogName, proxyStateDir } from '../proxy-dirs.mjs'

const T = mkdtempSync(join(tmpdir(), 'proxy-dirs-test-'))
let pass = 0
let fail = 0
const check = (id, ok, what, detail = '') => {
  if (ok) pass += 1; else fail += 1
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id}) ${what}${detail ? ` (${detail})` : ''}`)
}
const base = (name) => { const b = join(T, name); mkdirSync(b, { recursive: true }); return b }

try {
  // a：挑目录
  let b = base('a1')
  check('a1', chooseProxyDir(b) === join(b, 'trillion-context'), '都没有 → 新名字')
  b = base('a2'); mkdirSync(join(b, 'billion-context'))
  check('a2', chooseProxyDir(b) === join(b, 'billion-context'), '只有旧的 → 旧的（原地接着用）')
  b = base('a3'); mkdirSync(join(b, 'billion-context')); mkdirSync(join(b, 'trillion-context')); writeFileSync(join(b, 'trillion-context', 'x'), '')
  check('a3', chooseProxyDir(b) === join(b, 'trillion-context'), '两个都在、新的有东西 → 新的')
  b = base('a4'); mkdirSync(join(b, 'billion-context')); writeFileSync(join(b, 'billion-context', 'x'), ''); mkdirSync(join(b, 'trillion-context'))
  check('a4', chooseProxyDir(b) === join(b, 'billion-context'), '新的是空目录、旧的有东西 → 旧的')
  b = base('a5'); mkdirSync(join(b, 'billion-context')); mkdirSync(join(b, 'trillion-context'))
  check('a5', chooseProxyDir(b) === join(b, 'trillion-context'), '两个都是空目录 → 新的')
  b = base('a6'); writeFileSync(join(b, 'billion-context'), '')
  check('a6', chooseProxyDir(b) === join(b, 'trillion-context'), '旧名字是个文件不是目录 → 新的')

  // b：家目录、XDG
  const home = base('home')
  mkdirSync(join(home, '.local', 'state', 'billion-context'), { recursive: true })
  mkdirSync(join(home, '.config', 'trillion-context'), { recursive: true })
  check('b1', proxyStateDir({ env: {}, home }) === join(home, '.local', 'state', 'billion-context'), '状态目录：只有旧的 → ~/.local/state/billion-context')
  check('b2', proxyConfigDir({ env: {}, home }) === join(home, '.config', 'trillion-context'), '配置目录：新的在 → ~/.config/trillion-context')
  const xs = base('xdg-state')
  check('b3', proxyStateDir({ env: { XDG_STATE_HOME: xs }, home }) === join(xs, 'trillion-context'), 'XDG_STATE_HOME 换基目录')

  // c：配置文件名跟着目录走；环境变量优先
  check('c1', proxyConfigFile({ env: {}, home }) === join(home, '.config', 'trillion-context', 'trillion-context.json'), '新目录里是 trillion-context.json')
  const home2 = base('home2'); mkdirSync(join(home2, '.config', 'billion-context'), { recursive: true })
  check('c2', proxyConfigFile({ env: {}, home: home2 }) === join(home2, '.config', 'billion-context', 'billion-context.json'), '旧目录里是 billion-context.json')
  const f = join(T, 'elsewhere.json')
  check('c3', proxyConfigFile({ env: { TRILLION_CONFIG_FILE: f, BILI_CONFIG_FILE: join(T, 'no.json') }, home }) === f, 'TRILLION_CONFIG_FILE 优先')
  check('c4', proxyConfigFile({ env: { BILI_CONFIG_FILE: f }, home }) === f, '旧的 BILI_CONFIG_FILE 也认')

  // d：日志名
  check('d1', proxyLogName(join(T, 'x', 'trillion-context')) === 'trillion.log', '目录叫 trillion-context → trillion.log')
  check('d2', proxyLogName(join(T, 'x', 'billion-context')) === 'bili.log', '目录叫 billion-context → bili.log')
  const s1 = base('state-copy-1')
  check('d3', proxyLogName(s1) === 'bili.log', '别的名字、哪份都没有 → bili.log')
  writeFileSync(join(s1, 'trillion.log.old'), '')
  check('d4', proxyLogName(s1) === 'trillion.log', '别的名字、有 trillion.log.old → trillion.log')
  const s2 = base('state-copy-2'); writeFileSync(join(s2, 'bili.log'), '')
  check('d5', proxyLogName(s2) === 'bili.log', '别的名字、只有 bili.log → bili.log')
} finally {
  try { rmSync(T, { recursive: true, force: true }) } catch { /* */ }
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
