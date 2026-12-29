// 桥（packages/fish-bridge）：启动、收一句话到交给宿主、每一步请求改写、每次用工具，还有递旧话递得对不对、历史有没有改丢。
// 桥是现拼的（dist/ 不进仓库），装进它自己测试里那个假宿主；QQ 是假的，不出网。
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { pseudoId } from '../../../packages/ledger-core/ledger-core.mjs'
import { GROUP, GUEST, KEY, OWNER, SECRET, SELF, STRANGERS, makeHistory, makeTools } from '../data.mjs'
import { factDb } from '../facts-db.mjs'
import { time } from '../lib.mjs'

const TMP = process.env.FISH_SPEED_TMP
const PKG = fileURLToPath(new URL('../../../packages/fish-bridge/', import.meta.url))
const FILE = join(TMP, 'fish-bridge.mjs')

export default async function (b) {
  execFileSync(process.execPath, [join(PKG, 'scripts', 'build.mjs'), join(PKG, 'src', 'manifest.json'), '--out', FILE, '--force'], { stdio: ['ignore', 'ignore', 'inherit'] })
  process.env.FISH_BRIDGE_FILE = FILE
  await import('../../../packages/fish-bridge/test/_resolve.mjs')
  const H = await import('../../../packages/fish-bridge/test/_harness.mjs')

  const identity = await H.identity({ features: { desk: true } })
  const root = join(TMP, 'bridge-ledger') // 证据账开着：真装起来的桥每次请求都要记一笔
  mkdirSync(root, { recursive: true })
  writeFileSync(join(root, 'meta.json'), JSON.stringify({ schema: 1, epoch: 1, createdAt: '2026-11-19T03:00:00.000Z', tzOffsetMin: 540, by: 'bench', owner: { qqPrivate: pseudoId(KEY, 'qq:private', OWNER) } }))
  writeFileSync(join(root, 'salt'), KEY.toString('hex') + '\n')
  const mount = (opts = {}) => H.mount({ name: 'speed', identity, env: { FISH_LEDGER_DIR: root }, ...opts })

  if (b.wants('bridge.start')) {
    const samples = []
    for (let i = 0; i < b.size(1, 8); i++) {
      const t0 = performance.now()
      await import(`${pathToFileURL(FILE).href}?start=${i}`)
      const loaded = performance.now() - t0
      // apply 是同步的：在它前一刻排一个 setImmediate，轮到时它正好跑完
      let applied
      await mount({ beforeApply: () => { const t = performance.now(); setImmediate(() => { applied = performance.now() - t }) } })
      samples.push(loaded + applied)
    }
    b.speed('bridge.start', '桥装进宿主要多久（宿主启动时等这么久）', samples)
  }

  if (b.wants('bridge.step', 'bridge.history', 'bridge.prefix')) {
    const m = await mount()
    const tools = makeTools()
    for (const count of b.size([200], [2000, 10_000], [2000, 10_000, 30_000])) {
      for (const provider of ['deepseek-account', 'anthropic']) {
        const history = makeHistory(count)
        let messages = history.messages
        let last, sent
        let moved = 0
        let n = 0
        const recount = () => { if (last) { moved += changed(last, sent); n += last.messages.length } last = sent }
        const samples = await time(b.size(3, 40), () => { sent = m.llmStream()({ provider, model: 'm', sessionId: H.MAIN_SESSION, messages, tools }, () => undefined) }, {
          // 每一步历史都长一点，和真的一样；前一步的记账让它跑完，别算到这一步头上
          before: async (i) => { recount(); if (i >= 0) messages = [...messages, ...history.more()]; await new Promise((r) => setTimeout(r, 25)) },
        })
        recount()
        const params = { 消息: count, 渠道: provider }
        b.speed('bridge.step', '每一步请求出门前，桥改写历史花的', samples, params)
        b.quality('bridge.history', '改写以后历史里丢了、乱了的话', { ...damage(messages, sent.messages), floor: 0, unit: '条', better: 'lower' }, params)
        b.quality('bridge.prefix', '前一步送出去的话，这一步又被改了字的', { value: moved, n, floor: 0, unit: '条', better: 'lower' }, params)
      }
    }
  }

  if (b.wants('bridge.tool')) {
    const m = await mount()
    m.turn(1, `（QQ 私聊 · 兔 · qq:private:${OWNER}）\n看一下`, { kind: 'user', rpcId: 'sys-im-qq-1700000000001-1-a' })
    const calls = [
      { name: 'read', arguments: { file_path: join(m.fishHome, 'notes', 'a.md') } },
      { name: 'grep', arguments: { pattern: '热干面', path: m.fishHome } },
      { name: 'glob', arguments: { pattern: 'notes/**/*.md', path: m.fishHome } },
      { name: 'im_send', arguments: { chat: `qq:private:${OWNER}`, text: '看完了' } },
    ]
    let k = 0
    b.speed('bridge.tool', '每次用工具，桥查一遍该不该放', await time(b.size(4, 400), async () => {
      const one = calls[k++ % calls.length]
      const no = await m.call({ callId: `c${k}`, ...one })
      if (no !== undefined) throw new Error(`桥把主人轮里的 ${one.name} 挡了：${JSON.stringify(no).slice(0, 200)}`)
    }, { warm: b.size(1, 40) }))
  }

  if (b.wants('bridge.inbound', 'bridge.offer-late', 'bridge.offer', 'bridge.offer-noise', 'bridge.offer-leak')) {
    for (const count of b.size([2000], [2000, 50_000], [2000, 50_000, 200_000])) await inbound(b, H, await mount(), factDb(count))
  }
}

/** 收话这条路：假 QQ 交来一句 → 桥接上抬头、翻旧话 → 交给宿主开一轮 */
async function inbound(b, H, m, db) {
  const put = (name, value) => writeFileSync(join(m.stateDir, `local-bridge.${name}.json`), JSON.stringify(value))
  put('debounce', { ms: 0 }) // 等主人把话说完的那几秒是故意的，不算
  put('offer', { mode: 'on', factDb: db.path, stateAnchors: true }) // 多像才递，用桥自己的缺省门槛
  const ChatBridge = await m.ChatBridge()
  await H.until(() => ChatBridge.prototype.dispatchFollowup.toString().includes('lbAdminRole'))
  const qq = new ChatBridge({ admins: [OWNER], groups: [GROUP], selfId: SELF })
  qq.onSessionEvent()

  let arrived
  const keep = m.prompts.push
  m.prompts.push = (req) => { arrived?.({ at: performance.now(), text: String(req.content[0].text) }); return keep.call(m.prompts, req) }
  let mid = 0
  const say = async (text, group = false) => {
    const got = new Promise((resolve, reject) => { arrived = resolve; setTimeout(() => reject(new Error(`桥十秒没把话交出去：${text}`)), 10_000).unref() })
    const t0 = performance.now()
    const [chat, id, nick, role] = group ? [`group:${GROUP}`, GUEST, '阿明', 'member'] : [`private:${OWNER}`, OWNER, H.LABEL, 'admin']
    await qq.dispatchFollowup(chat, `<user_message qq="${id}" nickname="${nick}" mid="m${++mid}">\n${text}\n</user_message>`, role, nick)
    const { at, text: out } = await got
    return { ms: at - t0, out }
  }
  await say('先说一句热热身')
  const late = async () => (await m.readStatus()).offer.skippedBudget
  const before = await late()

  const params = { facts: db.facts.length }
  const samples = []
  const missed = []
  for (const n of db.needles) {
    const r = await say(n.query)
    samples.push(r.ms)
    if (!r.out.includes(n.body)) missed.push(n)
  }
  b.speed('bridge.inbound', '主人的话到了，过多久交给宿主（带翻旧话）', samples, params)
  b.speed('bridge.offer-late', `${db.needles.length} 次翻旧话里，超过 150 毫秒就没递的`, { value: await late() - before }, params, { unit: '次' })
  // 没递上的再问一遍：机器正忙时会超时，那算上面那一条，不算递错
  let hit = db.needles.length - missed.length
  for (const n of missed) if ((await say(n.query)).out.includes(n.body)) hit += 1
  b.quality('bridge.offer', '主人问起旧事，递上来的旧话里有没有那一句', { value: (hit / db.needles.length) * 100, n: db.needles.length, floor: 87 }, params)

  let noise = 0
  for (const text of STRANGERS) if ((await say(text)).out.includes('整理程序')) noise += 1
  b.quality('bridge.offer-noise', '说的是新鲜事，却硬接上旧话的', { value: noise, n: STRANGERS.length, floor: 1, unit: '次', better: 'lower' }, params)

  let leaked = 0
  const asked = [SECRET, '热干面买回来了没有', ...db.needles.map((n) => n.query)]
  for (const text of asked) {
    const { out } = await say(text, true)
    if (out.includes('整理程序') || out.replace(text, '').includes(SECRET) || db.needles.some((n) => out.includes(n.body))) leaked += 1
  }
  b.quality('bridge.offer-leak', '群里有人问，把主人的旧话递出去的', { value: leaked, n: asked.length, floor: 0, unit: '次', better: 'lower' }, params)
}

/** 说过的话（主人的、群里的、她的）改写以后都得在、顺序不变。桥有意拿掉的只有旧的系统提示副本和收尾假调用，不在这里面 */
function damage(before, after) {
  const spoken = before.filter((x) => (x.role === 'user' || x.role === 'assistant') && x.content[0].type === 'text')
  const out = new Map(after.map((x, i) => [x.id, { i, text: JSON.stringify(x.content) }]))
  let bad = 0
  let last = -1
  for (const x of spoken) {
    const y = out.get(x.id)
    if (!y || y.i < last || !y.text.includes(JSON.stringify(x.content[0].text).slice(1, -1))) bad += 1
    else last = y.i
  }
  return { value: bad, n: spoken.length }
}

/** 前一步送出去的，这一步得一个字不差：中间改了一条，模型那边从它往后的缓存就全白存。爬塔的旧局面是桥有意折的，不算 */
function changed(last, now) {
  const same = (x, y) => x === y || JSON.stringify(x) === JSON.stringify(y)
  return last.messages.filter((x, i) => !same(x, now.messages[i]) && !x.content[0].text?.startsWith('{"screen"')).length + (same(last.tools, now.tools) ? 0 : 1)
}
