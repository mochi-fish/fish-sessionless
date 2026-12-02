  // ---- 交还身体：身体进程没机会自己交还时（被杀、卡住、起不来），桥直接发这几条 OSC ----
  const vrcOscStr = (s) => { const b = Buffer.from(`${s}\0`, 'utf8'); return Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]) }
  const vrcOscMsg = (address, tag, value) => {
    const arg = Buffer.alloc(tag === 'f' || tag === 'i' ? 4 : 0)
    if (tag === 'f') arg.writeFloatBE(value)
    if (tag === 'i') arg.writeInt32BE(value)
    return Buffer.concat([vrcOscStr(address), vrcOscStr(`,${tag}`), arg])
  }
  const vrcReleaseOsc = (port) => new Promise((done) => {
    status.vrc.releasedByBridge += 1
    let sock
    const finish = () => { try { sock?.close() } catch { /* 关过了 */ } done() }
    const timer = setTimeout(finish, 1000)
    try {
      sock = dgramSocket('udp4')
      sock.once('error', () => { clearTimeout(timer); finish() })
      const msgs = [
        vrcOscMsg('/avatar/parameters/FBT/Enable', 'F'), vrcOscMsg('/input/Vertical', 'f', 0), vrcOscMsg('/input/Horizontal', 'f', 0),
        vrcOscMsg('/input/LookHorizontal', 'f', 0), vrcOscMsg('/input/Run', 'i', 0), vrcOscMsg('/chatbox/typing', 'F'),
      ]
      let left = msgs.length
      for (const m of msgs) {
        try { sock.send(m, Number(port), '127.0.0.1', () => { left -= 1; if (left === 0) { clearTimeout(timer); finish() } }) } catch { left -= 1 }
      }
      if (left === 0) { clearTimeout(timer); finish() }
    } catch (err) {
      vrcError(`交还的 OSC 没发出去：${err?.message ?? err}`)
      clearTimeout(timer)
      finish()
    }
  })
