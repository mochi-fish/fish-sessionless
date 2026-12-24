// 文字的几道小手续：洗弹幕、切句、敏感词。

/** 一行干净的字：去掉控制字符和看不见的字，空白并成一个，超长截断。 */
export function clean(text, max) {
  const line = String(text ?? '').normalize('NFC').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim()
  return [...line].slice(0, max).join('')
}

/** 敏感词表 → 命中判断。比较前去掉空白和标点，免得「敏 感 词」绕过去。 */
export function blocker(words) {
  const squash = s => String(s).normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}\p{Cf}]/gu, '')
  const list = words.map(squash).filter(Boolean)
  return text => {
    const flat = squash(text)
    return list.some(w => flat.includes(w))
  }
}

const END = /[。！？!?…\n]/
const TAIL = /[。！？!?…”’」』）)\s]/

/**
 * 边生成边切句。凑够 min 个字才切，太碎的话声音会一顿一顿；
 * 整轮最多 max 个字，到了就停在上一个完整的句子。
 */
export function splitter({ min, max }, emit) {
  let buffer = ''
  let used = 0
  let done = false
  const put = raw => {
    const text = clean(raw.replace(/[*_`#>~]/g, ''), Infinity)
    if (!/[\p{L}\p{N}]/u.test(text)) return
    const size = [...text].length
    if (used + size > max) {
      // 第一句就超长：硬截，总不能一声不吭
      if (!used) emit([...text].slice(0, max).join(''))
      done = true
      return
    }
    used += size
    emit(text)
  }
  return {
    push(delta) {
      if (done) return
      buffer += delta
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
      buffer = ''
      done = true
    },
  }
}
