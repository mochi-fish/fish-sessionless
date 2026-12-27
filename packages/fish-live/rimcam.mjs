// RimWorld 直播时的镜头：看哪里、拉多近。只决定，怎么动由 shoot 去做。
//
// 三种画面，前面的压过后面的：
//   出事：立刻移过去。袭击拉远，有人死伤推近，停一会儿让观众看清。
//   动手：她这一轮下命令的地方合成一框，刚好装得下。
//   闲着：时间在走又没事时，在工地和小人之间轮着看；有人被征召就一直框住他们。

export const CAMERA = {
  gapMs: 4000, // 两次动镜头至少隔这么久，要紧的事除外
  holdMs: 8000, // 要紧的事至少看这么久
  tourMs: 12_000, // 闲着时一个画面看多久
  close: 15, // 看一个人
  near: 18, // 最近也就这么近，再近看不出在哪
  wide: 26, // 袭击
  far: 34, // 一框最多拉这么远，再远小人就只剩几个点
}
const ASPECT = 16 / 9

const cell = s => {
  const m = /^(\d+),(\d+)$/.exec(s ?? '')
  return m && [Number(m[1]), Number(m[2])]
}
const point = ([x, z]) => ({ x1: x, x2: x, z1: z, z2: z })
const union = (a, b) => ({ x1: Math.min(a.x1, b.x1), x2: Math.max(a.x2, b.x2), z1: Math.min(a.z1, b.z1), z2: Math.max(a.z2, b.z2) })
/** 装下这一框要多大。游戏里的大小是画面高度的一半 */
const need = b => Math.max((b.z2 - b.z1 + 1) / 2, (b.x2 - b.x1 + 1) / 2 / ASPECT) * 1.4

/** shoot({ x, z, zoom }) 动镜头；people() 给小人的列表，照 list_colonists 的写法 */
export function createCamera({ shoot, people, now = Date.now, ...rest }) {
  const c = { ...CAMERA, ...rest }
  let site // 这一轮动手的地方
  let fresh = true // 下一条命令算新的一轮
  let due = false // 动手的地方变了，还没给观众看
  let shot // 现在的画面
  let at = -Infinity
  let held = -Infinity // 要紧的事看到什么时候
  let seen = new Map() // 小人上次在哪
  let looked = new Map() // 每个小人上次是什么时候看的
  let fighting = false
  let onSite = true

  const frame = b => ({ x: Math.round((b.x1 + b.x2) / 2), z: Math.round((b.z1 + b.z2) / 2), zoom: Math.min(c.far, Math.max(c.near, Math.round(need(b)))) })
  // 差不多的画面就不动，免得一直晃
  const alike = s => shot && Math.abs(s.x - shot.x) < shot.zoom * 0.4 * ASPECT && Math.abs(s.z - shot.z) < shot.zoom * 0.4 && s.zoom < shot.zoom * 1.2 && s.zoom > shot.zoom * 0.7
  async function take(s, always) {
    if (!always && alike(s)) return
    at = now()
    shot = s
    try { await shoot(s) } catch (e) {
      // 没动成就不知道画面在哪，下次照样移
      if (shot === s) shot = undefined
      throw e
    }
  }
  const free = () => now() >= held && now() - at >= c.gapMs

  return {
    /** 她在 x,z（到 x2,z2）下了命令 */
    async did({ x, z, x2, z2 }) {
      if (![x, z].every(Number.isInteger)) return
      const b = Number.isInteger(x2) && Number.isInteger(z2) ? union(point([x, z]), point([x2, z2])) : point([x, z])
      const both = site && !fresh && union(site, b)
      // 离得太远装不进一框，就只看新的
      site = both && need(both) <= c.far ? both : b
      fresh = false
      due = true
      if (free()) { due = false; await take(frame(site)) }
    },
    /** 要紧的事。kind 是游戏给的种类 */
    async event(kind, where) {
      const p = cell(where)
      if (!p) return
      held = now() + c.holdMs
      const zoom = /^(?:Threat|PawnTurnedHostile)/.test(kind) ? c.wide : kind === 'Fire' ? c.near + 4 : c.close
      await take({ x: p[0], z: p[1], zoom }, true)
    },
    /** 时间停了，接下来的命令另起一框 */
    rest() { fresh = true },
    /** 隔一两秒叫一次。running：时间在走 */
    async tick(running) {
      if (!free()) return
      if (due) { due = false; return take(frame(site)) }
      if (!running || !fighting && now() - at < c.tourMs) return
      const list = (await people()).map(p => ({ id: p.id, pos: cell(p.pos), drafted: /drafted/i.test(String(p.flags)) })).filter(p => p.pos)
      const fight = list.filter(p => p.drafted)
      fighting = fight.length > 0
      if (fighting) return take(frame(fight.map(p => point(p.pos)).reduce(union)))
      // 走动过的人在干活，先看他们；轮着来，最久没看的先看
      const moved = list.filter(p => seen.has(p.id) && String(seen.get(p.id)) !== String(p.pos))
      seen = new Map(list.map(p => [p.id, p.pos]))
      const when = p => looked.get(p.id) ?? -Infinity
      const who = (moved.length ? moved : list).toSorted((a, b) => when(a) - when(b) || 0)[0]
      onSite = !onSite || !who
      if (onSite && site) return take(frame(site))
      if (!who) return
      looked.set(who.id, now())
      await take({ x: who.pos[0], z: who.pos[1], zoom: c.close })
    },
    /** 换了殖民地 */
    reset() { site = shot = undefined; fresh = onSite = true; due = fighting = false; at = held = -Infinity; seen = new Map(); looked = new Map() },
  }
}
