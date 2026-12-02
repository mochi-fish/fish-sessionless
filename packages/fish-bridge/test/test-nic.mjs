// 第 59 条网卡那一道：web_fetch 的 url、learn_meme 的 imageUrl 指到这台电脑网卡上的地址（字面写的、或名字解析出来的），不放；
// WSL 那块虚拟网卡按整个子网算；网卡读不出 = 不放。每一轮都管，不看门的档位。
// 网卡和解析都用测试钩子换掉（FISH_LEDGER_TEST=1 时桥认 globalThis[Symbol.for('fish-ledger/test')] 的 ifAddrs / lookup），不出网。
// 地址用的是公网段里随手取的（AUD 会把文档段、内网段当本机先挡掉，测不到这一道）。
import { done, identity, mount, ok, until } from './_harness.mjs'

const HOOK = Symbol.for('fish-ledger/test')
let nicFails = false
globalThis[HOOK] = {
  ifAddrs: () => {
    if (nicFails) throw new Error('no interfaces')
    return {
      Ethernet: [{ address: '1.2.3.4', netmask: '255.255.255.0', family: 'IPv4', internal: false }],
      'vEthernet (WSL (Hyper-V firewall))': [{ address: '5.6.7.1', netmask: '255.255.255.0', family: 'IPv4', internal: false }],
      Loopback: [{ address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', internal: true }],
    }
  },
  lookup: async (host, o) => {
    const table = { 'mine.example.com': ['1.2.3.4'], 'wsl.example.com': ['5.6.7.99'], 'far.example.com': ['5.6.8.9'] }
    const list = table[host]
    if (list === undefined) { const e = new Error('ENOTFOUND'); e.code = 'ENOTFOUND'; throw e }
    if (o?.family === 6) return []
    return list.map((address) => ({ address, family: 4 }))
  },
}

const m = await mount({ name: 'nic', identity: await identity(), env: { FISH_LEDGER_TEST: '1' } })
const st0 = await until(async () => { const s = await m.readStatus(); return s.watchUrl?.selfTest === 'ok' ? s : null })
ok(st0?.watchUrl?.selfTest === 'ok', 'i1 第 59 条自查过了')

m.turn(1, '帮我打开这几个网页', { kind: 'user', clientTimeZone: 'UTC' })
const fetch = (url) => m.call({ name: 'web_fetch', arguments: { url } })
ok(typeof await fetch('http://1.2.3.4/x') === 'string', 'i2 字面写网卡上的地址：不放')
ok(typeof await fetch('http://5.6.7.20/') === 'string', 'i3 WSL 虚拟网卡的子网里：不放')
ok(await fetch('http://5.6.8.9/') === undefined, 'i4 别的公网地址：放')
ok(typeof await fetch('http://mine.example.com/') === 'string', 'i5 名字解析到网卡上的地址：不放')
ok(typeof await fetch('http://wsl.example.com/') === 'string', 'i6 名字解析到 WSL 子网：不放')
ok(await fetch('http://far.example.com/') === undefined, 'i7 名字解析到别的公网地址：放')
ok(typeof await fetch('http://nowhere.example.com/') === 'string', 'i8 解析不到：不放')
ok(typeof await m.call({ name: 'learn_meme', arguments: { imageUrl: 'http://1.2.3.4/a.png' } }) === 'string', 'i9 learn_meme 的 imageUrl 一样管')
const st1 = await m.readStatus()
ok(st1.watchUrl?.ownIf === 5, `i10 status.watchUrl.ownIf 记了几次（${st1.watchUrl?.ownIf}）`)

nicFails = true
ok(typeof await fetch('http://5.6.8.9/') === 'string', 'i11 网卡读不出：不放')
ok((await m.readStatus()).watchUrl?.ifFailed >= 1, 'i12 记 status.watchUrl.ifFailed')
nicFails = false
m.endTurn(1)

delete globalThis[HOOK]
done(m.tmp)
