// 文字的几道小手续：洗弹幕、切句、敏感词。

/** 一行干净的字：去掉控制字符和看不见的字，空白并成一个，超长截断。 */
export function clean(text, max) {
  const line = String(text ?? '').normalize('NFC').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim()
  return [...line].slice(0, max).join('')
}

// 连不上，请求根本没发出去的那几种
const NOT_SENT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH', 'EADDRNOTAVAIL', 'UND_ERR_CONNECT_TIMEOUT'])
/** fetch 抛的 TypeError：请求是不是肯定没发出去 */
export const notSent = err => NOT_SENT.has(err.cause?.code)
/** 请求发出去了，没等到回话：对方可能已经照做了 */
export const unsure = message => Object.assign(new Error(message), { unsure: true })
/** 工具抛的错怎么跟她说 */
export const failText = err => err.unsure
  ? `不知道做没做成：${err.message}可能已经做了，先查清楚现在的情况再决定，别直接重来，也别说成没做成。`
  : '没做成：' + err.message

/** 只留字：去掉空白和标点，大小写、全半角算一样 */
export const squash = s => String(s).normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}\p{Cf}]/gu, '')

/** 敏感词表 → 命中判断。比较前去掉空白和标点，免得「敏 感 词」绕过去。 */
export function blocker(words) {
  const list = words.map(squash).filter(Boolean)
  return text => {
    const flat = squash(text)
    return list.some(w => flat.includes(w))
  }
}

const END = /[。！？!?…\n]/
// 她写的标记：[开心]。名字对不对由外面看，这里只管摘出来，不念
const MARK = /[[【]([^[\]【】\n]{1,12})[\]】]/g
// 她让自己在游戏里做的事：[游戏：去砍树]。里面可以有标点，所以要在切句之前摘
const ORDER = /[[【]\s*游戏\s*[:：]([^\]】\n]{0,200})[\]】]/g
const ORDER_OPEN = /[[【](?:\s*(?:游(?:戏\s*(?:[:：][^\]】\n]{0,200})?)?)?)$/
const TAIL = /[。！？!?…”’」』）)\s]/

/**
 * 边生成边切句，emit(句子, [标记])。凑够 min 个字才切，太碎的话声音会一顿一顿；
 * 整轮最多 max 个字，到了就停在上一个完整的句子，end() 返回后面没切出来的。order(内容) 收她写给游戏那面的话，说满了字数也照收。
 */
export function splitter({ min, max }, emit, order = () => {}) {
  let raw = '' // 还没摘干净的
  let buffer = ''
  let used = 0
  let done = false
  let rest = '' // 超了字数没念的
  let marks = []
  const put = raw => {
    raw = raw.replace(MARK, (_, name) => { marks.push(name.trim()); return '' })
    const text = clean(raw.replace(/[*_`#>~]/g, ''), Infinity)
    if (!/[\p{L}\p{N}]/u.test(text)) return // 光有标记没有话：留给下一句
    const mine = marks
    marks = []
    const size = [...text].length
    if (used + size > max) {
      // 第一句就超长：硬截，总不能一声不吭
      if (!used) emit([...text].slice(0, max).join(''), mine)
      rest = used ? text : [...text].slice(max).join('')
      done = true
      return
    }
    used += size
    emit(text, mine)
  }
  return {
    push(delta) {
      raw = (raw + delta).replace(ORDER, (_, text) => { order(text.trim()); return '' })
      const open = raw.search(ORDER_OPEN)
      const ready = open < 0 ? raw : raw.slice(0, open)
      raw = raw.slice(ready.length)
      buffer += ready
      if (done) return
      for (let i = 0; i < buffer.length && !done; i++) {
        if (!END.test(buffer[i])) continue
        let j = i + 1
        while (j < buffer.length && TAIL.test(buffer[j])) j++
        // 句号后面可能还跟着引号，等下一个字来了再切
        if (j === buffer.length) return
        if ([...buffer.slice(0, j).trim()].length < min) { i = j - 1; continue }
        put(buffer.slice(0, j))
        buffer = buffer.slice(j)
        i = -1
      }
    },
    end() {
      if (!done && buffer.trim()) put(buffer)
      else if (done) rest += clean(buffer.replace(MARK, ''), Infinity)
      buffer = ''
      done = true
      return rest
    },
  }
}
