// anchor-check 的测试：不带参数跑（node --test tools/test/test-anchor-check.mjs）。
// 只用临时目录里现造的假桥、假 profile；不读任何装着的包（只有一条读这个包自己的 src/parts）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { makeScratch } from '../_lib/scratch.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const TOOL = join(HERE, '..', 'anchor-check.mjs')
const mod = await import(pathToFileURL(TOOL).href)

const run = (args, cwd) => {
  const r = spawnSync(process.execPath, [TOOL, ...args], { cwd, encoding: 'utf8', timeout: 60_000 })
  return { code: r.status, out: r.stdout ?? '', err: r.stderr ?? '' }
}
/** 报表里的行：| 类 | 锚点名 | 包 | 来源文件 | 期望 | 实际 | 结论 | 桥里 | */
const rowsOf = (out) => out.split('\n').filter((l) => /^\| [①②③表] \|/.test(l)).map((l) => {
  const c = l.slice(2, -2).split(' | ')
  return { cat: c[0], id: c[1], pkg: c[2], src: c[3], expect: c[4], actual: c[5], verdict: c[6], bridgeAt: c[7] }
})
const put = (file, text) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text) }

const withScratch = async (fn) => {
  const s = makeScratch('fish-bridge-anchor-')
  try { await fn(s.dir) } finally { assert.equal(s.cleanup(), true) }
}

// ---------------------------------------------------------------- 表
test('锚点表：行数、各包行数、id 不重复、字段齐', () => {
  const PKGS = ['fish', 'onebot', 'painter', 'meme', 'memewiki']
  const all = [...mod.ANCHORS, ...mod.FILES, ...mod.METHODS]
  assert.ok(mod.ANCHORS.length > 50, '字面锚点太少，表被截了？')
  for (const r of all) assert.ok(PKGS.includes(r.pkg), `不认识的包 ${r.pkg}`)
  const ids = mod.ANCHORS.map((a) => a.id)
  assert.equal(new Set(ids).size, ids.length, 'ANCHORS 的 id 有重复')
  for (const a of mod.ANCHORS) {
    assert.ok(Array.isArray(a.files) && a.files.length > 0, `${a.id} 没写 files`)
    assert.equal(typeof a.bridge, 'object', `${a.id} 没写 bridge`)
    const kinds = ['const', 'array', 'literal', 'text'].filter((k) => a.bridge[k] !== undefined)
    assert.equal(kinds.length, 1, `${a.id} 的 bridge 要正好一种认法`)
  }
  for (const f of [...mod.FILES, ...mod.METHODS]) {
    assert.equal(typeof f.file, 'string')
    assert.equal(typeof f.use, 'string')
    assert.doesNotMatch(f.use, /\d{3,}/, `use 里不写行号：${f.use}`)
  }
  assert.equal(mod.KNOWN_DEAD.size, 0)
  for (const name of Object.keys(mod.NOT_CHECKED)) assert.match(name, /^[A-Z][A-Z0-9_]*$/)
})

test('锚点表的注释里没有行号基准、改动史、本机路径', () => {
  const src = readFileSync(TOOL, 'utf8')
  const comments = src.split('\n').filter((l) => /^\s*\/\//.test(l))
  for (const l of comments) {
    assert.doesNotMatch(l, /\blb-[a-z0-9]/i, `注释里有旧桥名：${l}`)
    assert.doesNotMatch(l, /20\d\d-\d\d-\d\d|(?<![\d.])1[0-2]-[0-3]\d(?![\d.])/, `注释里有日期：${l}`)
    assert.doesNotMatch(l, /(?:^|[\s；、，（])\d{3,5}(?:\s*(?:定义|-\d{3,5}))/, `注释里有行号：${l}`)
  }
  assert.doesNotMatch(src, /USERPROFILE/)
  assert.doesNotMatch(src, /[A-Za-z]:[\\/]Users[\\/]/)
})

test('bridgeHas 要的字，这份桥的源码里都有（仓库里只有这一份桥，没有的就是一直跳过的死行）', () => {
  const parts = join(HERE, '..', '..', 'src', 'parts')
  const text = readdirSync(parts, { recursive: true }).filter((p) => p.endsWith('.mjs')).map((p) => readFileSync(join(parts, p), 'utf8')).join('\n')
  const wants = [...new Set(mod.ANCHORS.filter((a) => a.bridgeHas !== undefined).map((a) => a.bridgeHas))]
  assert.ok(wants.length > 0)
  for (const w of wants) assert.ok(text.includes(w), `桥的源码里没有「${w}」`)
})

// ---------------------------------------------------------------- 词法扫描
test('scanJs：只收字符串和模板片段，注释、正则不算', () => {
  const src = [
    "const a = 'x\\u4e2d' // 'y'",
    'const b = `t${1 + 1}u`',
    "const r = /'z'/g",
    "/* 'w' */ const c = \"q\"",
  ].join('\n')
  const { strings, bare } = mod.scanJs(src)
  const texts = strings.map((s) => s.text)
  assert.ok(texts.includes('x中'))
  assert.ok(texts.includes('t'))
  assert.ok(texts.includes('u'))
  assert.ok(texts.includes('q'))
  for (const no of ['y', 'w', "'z'", 'z']) assert.ok(!texts.includes(no), `不该收 ${no}`)
  assert.equal(bare.length, src.length)
  assert.equal(bare.split('\n').length, src.split('\n').length)
  assert.ok(!bare.includes('x中') && !bare.includes("'y'"))
  assert.equal(strings.find((s) => s.text === 'q').line, 4)
})

test('decodeJsString / readValueAt / matchBracket', () => {
  assert.equal(mod.decodeJsString('a\\nb\\x41\\u{1F41F}\\\'c'), 'a\nbA\u{1F41F}\'c')
  const s1 = "const X = '前' + '后'\n"
  assert.deepEqual(mod.readValueAt(s1, s1.indexOf('=') + 1), { kind: 'string', text: '前后' })
  const s2 = 'const R = /^a[/]b\\/c$/m\n'
  assert.deepEqual(mod.readValueAt(s2, s2.indexOf('=') + 1), { kind: 'regex', source: '^a[/]b\\/c$' })
  const s3 = 'const T = `x${y}`\n'
  assert.equal(mod.readValueAt(s3, s3.indexOf('=') + 1), null)
  const b = 'f([1, (2), {a: [3]}]) + 1'
  assert.equal(mod.matchBracket(b, 1), b.indexOf(') +'))
})

test('readValueAt 读带叫法的正则 lbDynRe：模板原文，${名字()} 只当占位', () => {
  const s1 = "const R = lbDynRe(() => String.raw`^## 你认识的(?:他|她|TA|\\{T\\}|(?:${OWNER_ALT()}))$`, '')\n"
  assert.deepEqual(mod.readValueAt(s1, s1.indexOf('=') + 1), { kind: 'regex', source: '^## 你认识的(?:他|她|TA|\\{T\\}|(?:⟨OWNER_ALT⟩))$', dyn: true })
  // 不带 String.raw 的模板：按字符串解码（\\d 成 \d）
  const s2 = 'const R = lbDynRe(() => `^a\\\\d(?:${OWNER_ALT()})`, "")\n'
  assert.deepEqual(mod.readValueAt(s2, s2.indexOf('=') + 1), { kind: 'regex', source: '^a\\d(?:⟨OWNER_ALT⟩)', dyn: true })
  // ${} 里是名字以外的表达式、不是箭头函数、模板没收尾：都读不懂
  for (const bad of [
    'const R = lbDynRe(() => String.raw`x${a + b}`, "")\n',
    'const R = lbDynRe(make, "")\n',
    'const R = lbDynRe(() => String.raw`x\n',
  ]) assert.equal(mod.readValueAt(bad, bad.indexOf('=') + 1), null, bad)
})

test('regexGroupAlts：每个组按自己这一层的 | 分，里层的组整段算一支', () => {
  const g = mod.regexGroupAlts('^- 你对(?:他|她|TA|\\{T\\}|(?:⟨OWNER_ALT⟩))有过[(|)]一句(a|b)')
  assert.deepEqual(g, [['⟨OWNER_ALT⟩'], ['他', '她', 'TA', '\\{T\\}', '(?:⟨OWNER_ALT⟩)'], ['a', 'b']])
  assert.deepEqual(mod.regexGroupAlts('(?<n>x|y)(?=z)\\(|\\)'), [['x', 'y'], ['z']])
})

test('import 不跑检查', async () => {
  await withScratch(async (dir) => {
    const f = join(dir, 'imp.mjs')
    put(f, `const m = await import(${JSON.stringify(pathToFileURL(TOOL).href)})\nprocess.stdout.write(JSON.stringify({ n: m.ANCHORS.length }))\n`)
    const r = spawnSync(process.execPath, [f], { encoding: 'utf8', timeout: 60_000 })
    assert.equal(r.status, 0, r.stderr)
    assert.deepEqual(JSON.parse(r.stdout), { n: mod.ANCHORS.length })
  })
})

// ---------------------------------------------------------------- 命令行
test('参数错都退 2', async () => {
  await withScratch(async (dir) => {
    let r = run([], dir)
    assert.equal(r.code, 2)
    assert.match(r.err, /用法/)
    r = run(['x.mjs', '--bogus'], dir)
    assert.equal(r.code, 2)
    assert.match(r.err, /不认识的参数 --bogus/)
    r = run(['x.mjs', '--profile'], dir)
    assert.equal(r.code, 2)
    r = run(['x.mjs', '--profile', join(dir, 'nope')], dir)
    assert.equal(r.code, 2)
    assert.match(r.err, /没有 node_modules/)
    mkdirSync(join(dir, 'p', 'node_modules'), { recursive: true })
    r = run([join(dir, 'missing-bridge.mjs'), '--profile', join(dir, 'p')], dir)
    assert.equal(r.code, 2)
    assert.match(r.err, /桥文件读不了/)
    r = run(['x.mjs', '--fish', join(dir, 'p')], dir)
    assert.equal(r.code, 2)
    assert.match(r.err, /没有 package\.json/)
  })
})

test('没给 --profile 也没给包目录：不猜缺省位置，dsh-fish / onebot 算「包不在」，可选的三个跳过', async () => {
  await withScratch(async (dir) => {
    put(join(dir, 'bridge.mjs'), 'export function apply () {}\n')
    const r = run([join(dir, 'bridge.mjs')], dir)
    assert.equal(r.code, 2, r.err)
    assert.match(r.out, /没给 --profile/)
    const rows = rowsOf(r.out)
    assert.ok(rows.length > 0)
    assert.ok(rows.every((x) => ['桥已不用', '包不在', '可选插件不在（不查）'].includes(x.verdict)), '空桥 + 没有包：只该有这三种')
    assert.ok(rows.some((x) => x.verdict === '包不在'))
    const optional = ['dsh-doubao-painter', 'dsh-meme', 'dsh-memewiki']
    assert.ok(!rows.some((x) => x.verdict === '包不在' && optional.includes(x.pkg)), '可选的三个不算「包不在」')
    assert.ok(!rows.some((x) => x.verdict === '可选插件不在（不查）' && !optional.includes(x.pkg)), 'dsh-fish / onebot 不跳过')
    assert.ok(rows.some((x) => x.verdict === '可选插件不在（不查）' && x.actual === '没给这个包的目录'))
    assert.match(r.out, /可选插件不在 [1-9]\d*）/)
    assert.ok(!r.out.includes('.dsh'), '不该提到任何 .dsh 下的缺省位置')
  })
})

test('可选插件：profile 里没装的跳过、不算进退出码；装了的照查', async () => {
  await withScratch(async (dir) => {
    const nm = join(dir, 'profile', 'node_modules')
    put(join(nm, 'dsh-memewiki', 'package.json'), JSON.stringify({ name: 'dsh-memewiki', version: '0.1.20' }))
    put(join(dir, 'bridge.mjs'), 'export function apply () {}\n')
    const r = run([join(dir, 'bridge.mjs'), '--profile', join(dir, 'profile')], dir)
    const rows = rowsOf(r.out)
    // 空桥：常量、字面量那几行先落「桥已不用」，剩下的（按路径读的文件等）才看包在不在
    const of = (pkg) => rows.filter((x) => x.pkg === pkg && x.verdict !== '桥已不用')
    assert.ok(of('dsh-meme').length > 0 && of('dsh-meme').every((x) => x.verdict === '可选插件不在（不查）' && x.actual === '这个 profile 里没装'), r.out)
    assert.ok(of('dsh-doubao-painter').every((x) => x.verdict === '可选插件不在（不查）'))
    assert.ok(!rows.some((x) => x.pkg === 'dsh-memewiki' && (x.verdict === '可选插件不在（不查）' || x.verdict === '包不在')), '装了的照查')
    // dsh-fish、onebot 没装照旧算「包不在」，退 2
    assert.ok(rows.some((x) => x.pkg === 'dsh-fish' && x.verdict === '包不在'))
    assert.equal(r.code, 2)
    // 表情包装上（缺 memes 目录）：它那几行照查，查不到就是「没找到」，不跳过
    put(join(nm, 'dsh-meme', 'package.json'), JSON.stringify({ name: 'dsh-meme', version: '0.1.81' }))
    const r2 = run([join(dir, 'bridge.mjs'), '--profile', join(dir, 'profile')], dir)
    const meme2 = rowsOf(r2.out).filter((x) => x.pkg === 'dsh-meme' && x.verdict !== '桥已不用')
    assert.ok(meme2.length > 0 && !meme2.some((x) => x.verdict === '可选插件不在（不查）' || x.verdict === '包不在'), r2.out)
    assert.equal(r2.code, 1)
  })
})

test('带叫法的正则（lbDynRe）：读得懂就照查；桥改了字报「表跟不上桥」，少认一种代称报「桥只认「他」」', async () => {
  await withScratch(async (dir) => {
    const fish = join(dir, 'fish')
    put(join(fish, 'package.json'), JSON.stringify({ name: 'dsh-fish', version: '1.1.1' }))
    put(join(fish, 'lib', 'people.js'), "export function ownerLines (t) {\n  return ['- 你记着{T}说过的一句：「' + t + '」']\n}\n")
    const bridge = (group, text = '说过的一句：「') => [
      "const OWNER_ALT = () => '主人'",
      'const lbDynRe = (fn, flags) => new RegExp(fn(), flags)',
      `const KNOW_HEARD_RE = lbDynRe(() => String.raw\`^- 你记着(?:${group}|(?:\${OWNER_ALT()}))${text}\`, '')`,
      'export function apply () { return KNOW_HEARD_RE }',
      '',
    ].join('\n')
    const row = (out) => rowsOf(out).find((x) => x.id === 'KNOW_HEARD_RE@1.1.0')
    put(join(dir, 'b1.mjs'), bridge('他|她|TA|\\{T\\}'))
    let r = run([join(dir, 'b1.mjs'), '--fish', fish], dir)
    assert.equal(row(r.out)?.verdict, '在', r.out)
    assert.match(row(r.out).actual, /桥按代称认/)
    assert.equal(rowsOf(r.out).find((x) => x.id === 'KNOW_HEARD_RE')?.verdict, '这一版已不出（桥留着给旧版）')
    put(join(dir, 'b2.mjs'), bridge('他|TA|\\{T\\}'))
    r = run([join(dir, 'b2.mjs'), '--fish', fish], dir)
    assert.equal(row(r.out)?.verdict, '上游按代称填，桥只认「他」', r.out)
    assert.match(row(r.out).actual, /缺：她/)
    assert.equal(r.code, 1)
    put(join(dir, 'b3.mjs'), bridge('他|她|TA|\\{T\\}', '说过一句：「'))
    r = run([join(dir, 'b3.mjs'), '--fish', fish], dir)
    assert.equal(row(r.out)?.verdict, '表跟不上桥', r.out)
    assert.match(row(r.out).actual, /不再含：说过的一句：「/)
  })
})

test('在 / 没找到 / 表里没有，以及退出码', async () => {
  await withScratch(async (dir) => {
    const nm = join(dir, 'profile', 'node_modules')
    put(join(nm, 'dsh-fish', 'package.json'), JSON.stringify({ name: 'dsh-fish', version: '1.1.1' }))
    put(join(nm, 'dsh-fish', 'lib', 'identity.js'), [
      "export const IDENTITY_SECTION = 'fish:identity'",
      "// 'fish:wake' 只写在注释里，不算",
      '',
    ].join('\n'))
    put(join(dir, 'bridge.mjs'), [
      "const FISH_SECTION = 'fish:identity'",
      "const FISH_WAKE_SECTION = 'fish:wake'",
      "const MADE_UP_SEEN = '编的'",
      'export function apply () { return [FISH_SECTION, FISH_WAKE_SECTION, MADE_UP_SEEN] }',
      '',
    ].join('\n'))
    const r = run([join(dir, 'bridge.mjs'), '--profile', join(dir, 'profile')], dir)
    const rows = rowsOf(r.out)
    const byId = (id) => rows.find((x) => x.id === id)
    assert.equal(byId('FISH_SECTION')?.verdict, '在', r.out)
    assert.match(byId('FISH_SECTION').bridgeAt, /^1 定义 \/ 用在 4$/)
    assert.equal(byId('FISH_WAKE_SECTION')?.verdict, '没找到')
    assert.equal(byId('MADE_UP_SEEN')?.verdict, '表里没有')
    assert.equal(byId('FISH_APPOINT_MARK')?.verdict, '桥已不用', '桥里没有的常量跳过')
    assert.ok(rows.filter((x) => x.pkg === 'dsh-onebot-qq').every((x) => x.verdict === '包不在' || x.verdict === '桥已不用'))
    assert.equal(r.code, 1, '有「没找到」时退 1')
    assert.match(r.out, /退出码 1/)

    // 直接给 node_modules 也行，结论一样
    const r2 = run([join(dir, 'bridge.mjs'), '--profile', nm], dir)
    assert.equal(r2.code, 1)
    assert.deepEqual(rowsOf(r2.out).map((x) => x.verdict), rows.map((x) => x.verdict))

    // 上游补上以后：只剩「表里没有」和「包不在」，退 2
    put(join(nm, 'dsh-fish', 'lib', 'identity.js'), "export const A = 'fish:identity'\nexport const B = 'fish:wake'\n")
    const r3 = run([join(dir, 'bridge.mjs'), '--fish', join(nm, 'dsh-fish')], dir)
    const rows3 = rowsOf(r3.out)
    assert.equal(rows3.find((x) => x.id === 'FISH_WAKE_SECTION')?.verdict, '在')
    assert.ok(!rows3.some((x) => x.verdict === '没找到' && x.pkg !== 'dsh-fish'))
  })
})

test('dsh-fish 照桥的找法：有 @ssamurias/dsh-fish 用它，否则 dsh-fish', async () => {
  await withScratch(async (dir) => {
    const nm = join(dir, 'profile', 'node_modules')
    put(join(nm, 'dsh-fish', 'package.json'), JSON.stringify({ name: 'dsh-fish', version: '1.1.0' }))
    put(join(dir, 'bridge.mjs'), 'export function apply () {}\n')
    const r = run([join(dir, 'bridge.mjs'), '--profile', join(dir, 'profile')], dir)
    assert.match(r.out, /- dsh-fish：.*（1\.1\.0）/)
    assert.doesNotMatch(r.out, /装了两份/)
    put(join(nm, '@ssamurias', 'dsh-fish', 'package.json'), JSON.stringify({ name: '@ssamurias/dsh-fish', version: '1.0.0' }))
    const r2 = run([join(dir, 'bridge.mjs'), '--profile', join(dir, 'profile')], dir)
    assert.match(r2.out, /- dsh-fish：.*@ssamurias.*（1\.0\.0）/)
    assert.match(r2.out, /装了两份.*@ssamurias 那份/)
    // 单独给 --fish 盖过 --profile，也不再报两份
    const r3 = run([join(dir, 'bridge.mjs'), '--profile', join(dir, 'profile'), '--fish', join(nm, 'dsh-fish')], dir)
    assert.match(r3.out, /- dsh-fish：.*（1\.1\.0）/)
    assert.doesNotMatch(r3.out, /装了两份/)
  })
})

test('--json：不写进 profile、不覆盖、写出来的是同一份结论', async () => {
  await withScratch(async (dir) => {
    const nm = join(dir, 'profile', 'node_modules')
    mkdirSync(nm, { recursive: true })
    put(join(dir, 'bridge.mjs'), 'export function apply () {}\n')
    let r = run([join(dir, 'bridge.mjs'), '--profile', join(dir, 'profile'), '--json', join(dir, 'profile', 'out.json')], dir)
    assert.equal(r.code, 2)
    assert.match(r.err, /不能写在 profile 目录/)
    assert.ok(!existsSync(join(dir, 'profile', 'out.json')))
    put(join(dir, 'taken.json'), '{}')
    r = run([join(dir, 'bridge.mjs'), '--profile', join(dir, 'profile'), '--json', join(dir, 'taken.json')], dir)
    assert.equal(r.code, 2)
    assert.match(r.err, /不覆盖/)
    assert.equal(readFileSync(join(dir, 'taken.json'), 'utf8'), '{}')
    r = run([join(dir, 'bridge.mjs'), '--profile', join(dir, 'profile'), '--json', join(dir, 'out', 'r.json')], dir)
    const j = JSON.parse(readFileSync(join(dir, 'out', 'r.json'), 'utf8'))
    assert.equal(j.exitCode, r.code)
    assert.equal(j.rows.length, rowsOf(r.out).length)
  })
})

test('--find：只报这段字在哪个文件、几处', async () => {
  await withScratch(async (dir) => {
    const nm = join(dir, 'profile', 'node_modules')
    put(join(nm, 'dsh-meme', 'package.json'), JSON.stringify({ name: 'dsh-meme', version: '0.1.0' }))
    put(join(nm, 'dsh-meme', 'lib', 'a.js'), "const s = '找这句话'\n// 找这句话\n")
    put(join(nm, 'dsh-meme', 'lib', 'b.js'), "const t = '别的'\n")
    const r = run(['--find', '找这句话', '--profile', join(dir, 'profile')], dir)
    assert.equal(r.code, 0, r.err)
    assert.match(r.out, /lib\/a\.js：字符串里 1 处（行 1），代码里 0，连注释 2/)
    assert.ok(!r.out.includes('lib/b.js'))
    assert.match(r.out, /== dsh-fish：目录不在/)
  })
})
