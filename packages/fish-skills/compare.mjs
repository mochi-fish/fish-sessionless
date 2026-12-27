// 给主人看的样子：和点过头的那版比，哪几行是新的；看不见的字符写明白。

/** 零宽、控制方向、私用区这类看不见的字，藏得住话。换行、制表和表情后面跟的 FE0F 不算 */
const HIDDEN = /(?![\t\n\uFE0F])[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Zl}\p{Zp}\p{Variation_Selector}\u115F\u1160\u2800\u3164\uFFA0]/gu
const reveal = text => text.replaceAll('\r\n', '\n').replace(HIDDEN, c => `⟦${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}⟧`)

/** 两段文字逐行比，返回 [记号, 这一行]：空格是没变，+ 是新加，- 是去掉 */
export function compare(before, after) {
  const a = before === undefined ? [] : reveal(before).split('\n')
  const b = after === undefined ? [] : reveal(after).split('\n')
  let [head, tail] = [0, 0]
  while (head < a.length && head < b.length && a[head] === b[head]) head++
  while (tail < a.length - head && tail < b.length - head && a.at(-1 - tail) === b.at(-1 - tail)) tail++
  const [x, y] = [a.slice(head, a.length - tail), b.slice(head, b.length - tail)]
  const same = line => [' ', line]
  const middle = []
  if (x.length * y.length > 4_000_000) middle.push(...x.map(l => ['-', l]), ...y.map(l => ['+', l])) // 太长就不细比
  else {
    // 最长公共子序列
    const len = Array.from({ length: x.length + 1 }, () => new Uint16Array(y.length + 1))
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) len[i][j] = x[i] === y[j] ? len[i + 1][j + 1] + 1 : Math.max(len[i + 1][j], len[i][j + 1])
    let [i, j] = [0, 0]
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { middle.push(same(x[i++])); j++ }
      else if (j >= y.length || i < x.length && len[i + 1][j] >= len[i][j + 1]) middle.push(['-', x[i++]])
      else middle.push(['+', y[j++]])
    }
  }
  return [...a.slice(0, head).map(same), ...middle, ...tail ? a.slice(-tail).map(same) : []]
}

/** 两版各是 [[路径, 文字], …]。没有旧的就全当没变，免得整页都是加号 */
export function compareFiles(before, after) {
  if (!before) return after.map(([path, text]) => ({ path, lines: reveal(text).split('\n').map(l => [' ', l]) }))
  const [old, now] = [new Map(before), new Map(after)]
  return [...new Set([...now.keys(), ...old.keys()])].map(path => ({ path, lines: compare(old.get(path), now.get(path)) }))
}
