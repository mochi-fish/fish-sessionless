// 数钱：字数估 token、和上一个请求比前缀估缓存、按价算钱、到顶就停。
/** 每百万 token 的美元。peak 是忙时的倍数：世界时工作日 1–4 点、6–10 点 */
export const PRICES = {
  'deepseek-flash': { miss: 0.15, hit: 0.003, out: 0.6 },
  'deepseek-v4-pro': { miss: 0.66, hit: 0.022, out: 1.98 },
}
/** 缓存按块记，不满一块的不算。官方以前写的是 64，这里取 128，往少里估 */
export const BLOCK = 128
const WIDE = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f\u2010-\u2027]/

/** 中文一个字 0.6，别的 0.3 */
export function tokens (text) {
  let n = 0
  for (let i = 0; i < text.length; i++) n += WIDE.test(text[i]) ? 0.6 : 0.3
  return Math.ceil(n)
}

export function samePrefix (a, b) {
  const top = Math.min(a.length, b.length)
  // 先跳着比，再一个字一个字比
  let i = 0
  while (i + 4096 <= top && a.slice(i, i + 4096) === b.slice(i, i + 4096)) i += 4096
  while (i < top && a[i] === b[i]) i++
  return i
}

export const peakAt = (ms) => {
  const d = new Date(ms)
  const h = d.getUTCHours()
  return d.getUTCDay() % 6 !== 0 && ((h >= 1 && h < 4) || (h >= 6 && h < 10))
}

export const cost = (u, price, peak = false) => (u.miss * price.miss + u.hit * price.hit + u.out * price.out) / 1e6 * (peak ? 2 : 1)

/** 一共花了多少，还许不许再问。usage 是 { hit, miss, out } */
export class Meter {
  constructor ({ price, maxUsd = Infinity, maxRequests = Infinity }) {
    Object.assign(this, { price, maxUsd, maxRequests, usd: 0, requests: 0 })
  }

  /** 问之前先看：这一问最多要花多少，加上去会不会过顶。过了就回为什么 */
  refuse (worst, at = Date.now()) {
    if (this.requests + 1 > this.maxRequests) return `问满 ${this.maxRequests} 次了`
    if (this.usd + cost(worst, this.price, peakAt(at)) > this.maxUsd) return `花到 ${this.usd.toFixed(4)} 美元，再问一次可能就过 ${this.maxUsd} 了`
  }

  /** 发出去就先占住，回来再按真的改。并着问的几个加起来也不会冲过顶 */
  hold (worst, at = Date.now()) {
    const usd = cost(worst, this.price, peakAt(at))
    this.usd += usd
    this.requests++
    const settle = (u) => { const real = cost(u, this.price, peakAt(at)); this.usd += real - usd; return real }
    return Object.assign(settle, { usd })
  }
}
