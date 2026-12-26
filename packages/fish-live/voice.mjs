import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

// 语音。beep 不用显卡；openai 发 JSON；breeze 发表单，每句都带参考音。换引擎只改配置。
// 出来的一律是单声道 16 位小端 PCM，边收边给舞台页。

const RATE = 24_000

/** 没有显卡也能彩排：按字数出一段柔和的「嘟嘟」，长短和真说话差不多。 */
export async function * beep(text) {
  const chars = [...text]
  const per = Math.round(RATE * 0.2)
  for (let c = 0; c < chars.length; c++) {
    const buf = Buffer.alloc(per * 2)
    const silent = /[\p{P}\s]/u.test(chars[c])
    const hz = 300 + (chars[c].codePointAt(0) % 12) * 20
    if (!silent) {
      for (let i = 0; i < per; i++) {
        buf.writeInt16LE(Math.round(Math.sin(2 * Math.PI * hz * i / RATE) * Math.sin(Math.PI * i / per) * 5000), i * 2)
      }
    }
    yield buf
  }
}

/** 去掉 WAV 头。不是 WAV 就原样过。 */
export async function * unwav(chunks, onRate) {
  let head = Buffer.alloc(0)
  let open = false
  for await (const chunk of chunks) {
    if (open) { yield chunk; continue }
    head = Buffer.concat([head, chunk])
    if (head.length < 12) continue
    if (head.toString('latin1', 0, 4) !== 'RIFF') { open = true; yield head; continue }
    let at = 12
    while (at + 8 <= head.length) {
      const id = head.toString('latin1', at, at + 4)
      const size = head.readUInt32LE(at + 4)
      if (id === 'data') {
        open = true
        if (head.length > at + 8) yield head.subarray(at + 8)
        break
      }
      if (id === 'fmt ' && at + 24 <= head.length) {
        const [format, channels, rate, bits] = [head.readUInt16LE(at + 8), head.readUInt16LE(at + 10), head.readUInt32LE(at + 12), head.readUInt16LE(at + 22)]
        if (![1, 0xfffe].includes(format) || channels !== 1 || bits !== 16) throw new Error('语音要单声道 16 位 PCM。')
        onRate(rate)
      }
      at += 8 + size + (size % 2)
    }
  }
  if (!open) throw new Error('语音服务没给出声音。')
}

/** 按配置合成一句。返回 { rate, chunks }；rate 在第一块出来以后才准。 */
export function synthesize(text, tts, signal) {
  const out = { rate: tts.sampleRate ?? RATE }
  if (tts.engine === 'beep') return { ...out, rate: RATE, chunks: beep(text) }
  out.chunks = (async function * () {
    const key = process.env.FISH_LIVE_TTS_KEY
    const headers = key ? { authorization: 'Bearer ' + key } : {}
    let body
    if (tts.engine === 'breeze') {
      const audio = await readFile(tts.refAudio).catch(() => { throw new Error('读不到参考音，看看 tts.refAudio。') })
      body = new FormData()
      for (const [k, v] of Object.entries({ ...tts.body, ref_text: tts.refText, text })) body.set(k, String(v))
      body.set('ref_audio', new Blob([audio], { type: 'audio/wav' }), basename(tts.refAudio))
    } else {
      headers['content-type'] = 'application/json'
      body = JSON.stringify({ response_format: 'pcm', ...tts.body, input: text })
    }
    let res
    // Breeze 一次只合成一句。刚掐掉的那句它还没停下时会回 409，等一等再试
    for (let i = 0; ; i++) {
      res = await fetch(tts.url, { method: 'POST', headers, body, signal })
      if (res.status !== 409 || tts.engine !== 'breeze' || i === 20) break
      await res.body?.cancel()
      await delay(250, undefined, { signal })
    }
    if (!res.ok) {
      await res.body?.cancel()
      // 4xx 是这句话或配置不对，再试也一样
      throw Object.assign(new Error('语音服务回了 ' + res.status), { hopeless: res.status >= 400 && res.status < 500 && ![408, 409, 429].includes(res.status) })
    }
    const type = res.headers.get('content-type') ?? ''
    if (!/^(audio\/|application\/octet-stream)/i.test(type)) {
      await res.body?.cancel()
      throw Object.assign(new Error('语音服务回的不是声音：' + type.slice(0, 60)), { hopeless: true })
    }
    yield * unwav((async function * () { for await (const c of res.body) yield Buffer.from(c) })(), rate => { out.rate = rate })
  })()
  return out
}

/** 开播前看一眼语音服务在不在。只要有人答话就算在，答什么都行。 */
export async function reachable(tts) {
  if (tts.engine === 'beep') return
  try {
    const res = await fetch(tts.url, { signal: AbortSignal.timeout(5000) })
    await res.body?.cancel()
  } catch {
    throw new Error('连不上语音服务，先别开播。看看语音服务和通到它的隧道开着没有。')
  }
}

/**
 * 台词队列。一句一句给舞台页；念完一句（舞台页说念完了）才放下一句。
 * 排队时就先合成，所以句与句之间不用等。一次回复的几句连着念，两次回复之间至少隔 gapMs。
 * keep(一句) 在它念完时叫一次，声音是完整的。
 * 没合成出来就隔一会儿再试，试满 retryMs 才放弃。没念成的都告诉 lost(文字)。隧道断了重连要几秒，后面的句子等着，先后不乱。
 */
export function createVoice({ tts, emit, lost = () => {}, keep = () => {}, gapMs = 0, retryMs = 30_000, now = Date.now, max = 60, ttlMs = 180_000, synthMs = 60_000 }) {
  let queue = []
  let playing
  let working // 正在合成的那句。被挤掉的也算，等它真的收了尾才合成下一句
  let seq = 0
  let onAir // 最近念的是哪一次回复
  let endedAt = -Infinity
  const count = { spoken: 0, dropped: 0, failed: 0 }
  const stats = { firstMs: undefined, error: undefined }

  function drop(line) {
    line.abort.abort()
    line.wake()
    count.dropped++
  }

  /** 先收着声音，舞台页来取的时候边收边给。 */
  function start(line) {
    working = line
    line.job = (async () => {
      const giveUp = Date.now() + retryMs
      for (let wait = 1000; ; wait = Math.min(wait * 2, 8000)) {
        const err = await attempt(line)
        if (!err || line.abort.signal.aborted) break
        stats.error = err.name === 'TypeError' ? '连不上语音服务。' : err.name === 'TimeoutError' ? '语音服务太久没答完。' : err.message
        // 已经念了半句就不从头再来
        if (err.hopeless || playing === line || Date.now() + wait > giveUp) {
          count.failed++
          line.failed = true
          lost(line.text)
          break
        }
        line.chunks = []
        line.bytes = 0
        await delay(wait, undefined, { signal: line.abort.signal }).catch(() => {})
      }
      line.done = true
      working = undefined
      line.wake()
      pump()
    })()
  }
  /** 合成一次。没成就返回出了什么错。 */
  async function attempt(line) {
    line.started = now()
    try {
      const voice = synthesize(line.text, tts, AbortSignal.any([line.abort.signal, AbortSignal.timeout(synthMs)]))
      for await (const chunk of voice.chunks) {
        if (line.abort.signal.aborted) return
        if (!line.chunks.length) stats.firstMs = line.firstMs = now() - line.started
        line.rate = voice.rate
        line.chunks.push(chunk)
        line.bytes += chunk.length
        line.wake()
        pump()
      }
      if (!line.chunks.length) throw new Error('语音服务没给出声音。')
      stats.error = undefined
    } catch (err) {
      return err
    }
  }

  function pump() {
    // 同一时刻只合成一句，显卡不打架
    if (!working) {
      const next = queue.find(l => !l.job)
      if (next) start(next)
    }
    if (playing) return
    while (queue.length) {
      const line = queue[0]
      if (line.failed) { queue.shift(); continue }
      if (now() > line.expires) { queue.shift(); drop(line); lost(line.text); continue }
      if (line.reply !== onAir && now() - endedAt < gapMs) return // tick 会再来看
      // 合成比说话慢一点的时候，先攒一小段再放，免得一句话中间断断续续。
      // 实测约慢一成，所以长句要多攒：按一个字 0.2 秒估整句长度，至少攒一成半
      const need = Math.max(tts.bufferMs ?? 1000, [...line.text].length * 200 * 0.15)
      if (!line.chunks.length || (!line.done && line.bytes / 2 / line.rate * 1000 < need)) return
      queue.shift()
      playing = line
      onAir = line.reply
      line.playAt = now()
      emit('line', { id: line.id, text: line.text, rate: line.rate, cues: line.cues, reply: line.reply, firstMs: line.firstMs })
      return pump()
    }
  }

  return {
    count,
    stats,
    /** 排一句。reply 是第几次回复：正在念的那次总让它念完，急的排到别的回复前面，一句都不丢。 */
    add(text, priority = 1, cues = [], reply) {
      if (queue.length >= max) { count.dropped++; lost(text); return false }
      let wake
      const line = {
        id: String(++seq), text, cues, priority, reply, expires: now() + ttlMs, chunks: [], bytes: 0, done: false, abort: new AbortController(),
        next: undefined, wake: () => { wake?.(); line.next = new Promise(r => { wake = r }) },
      }
      line.wake()
      const i = queue.findIndex(l => l.priority < priority && l.reply !== onAir && l.reply !== reply)
      queue.splice(i < 0 ? queue.length : i, 0, line)
      pump()
      return true
    },
    /** 舞台页说这句念完了 */
    ended(id) {
      if (playing?.id !== id) return
      if (playing.done && !playing.failed) keep(playing)
      playing.abort.abort()
      playing = undefined
      endedAt = now()
      count.spoken++
      pump()
    },
    /** 舞台页没了或卡住了：别让一句话永远占着 */
    tick() {
      if (playing?.done) {
        const seconds = playing.bytes / 2 / playing.rate
        if (now() - playing.playAt > seconds * 1000 + 8000) this.ended(playing.id)
      }
      pump()
    },
    find: id => playing?.id === id ? playing : undefined,
    clear() {
      for (const l of queue) drop(l)
      queue = []
      if (playing) { drop(playing); playing = undefined; endedAt = now() }
      emit('stop', {})
    },
    /** 只留这一次回复的，别的都不念了。正在念的那句让它念完 */
    only(reply) {
      const others = queue.filter(l => l.reply !== reply)
      queue = queue.filter(l => l.reply === reply)
      others.forEach(drop)
    },
    get backlog() { return queue.length + (playing ? 1 : 0) },
    get current() { return playing && { id: playing.id, text: playing.text, rate: playing.rate, cues: playing.cues } },
  }
}
