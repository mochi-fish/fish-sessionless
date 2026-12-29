// 公开题怎么算分。gold 是答案在哪几条里，ranked 是引擎给的编号，按名次排。
//   any   头 k 条里有一条就算对
//   frac  该有的几条，头 k 条里占了几成（别人写的 R@5 多半是这个，也有写 any 的，比之前先看清）
//   all   该有的几条全在头 k 条里才算对
export function scoreHits(gold, ranked, k) {
  const top = new Set(ranked.slice(0, k))
  const hit = gold.filter((g) => top.has(g)).length
  return { any: hit > 0 ? 1 : 0, frac: hit / gold.length, all: hit === gold.length ? 1 : 0 }
}

/** 引擎一句一句地给，题目却按整段聊天算：同一段只留头一次出现 */
export const firstOfEach = (ids, groupOf) => [...new Set(ids.map(groupOf))]

/** 一项一项地攒，最后各取平均，乘一百 */
export function tally() {
  const sums = new Map()
  return {
    add(scores) {
      for (const [name, v] of Object.entries(scores)) {
        const s = sums.get(name) ?? { sum: 0, n: 0 }
        s.sum += v
        s.n++
        sums.set(name, s)
      }
    },
    done: () => [...sums].map(([name, { sum, n }]) => ({ name, value: Math.round(sum / n * 10000) / 100, n })),
  }
}
