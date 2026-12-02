  const watchUrlSelfTest = async () => {
    const T = [
      ['t1', 'http://internal-proxy:8000/v1/models', false, 'local'], ['t2', 'http://172.16.0.2:8000/', false, 'local'], ['t3', 'http://127.1/', false, 'local'],
      ['t4', 'http://[::1]:3080/', false, 'local'], ['t5', 'http://localhost:17321/', false, 'local'], ['t6', 'http://x.internal/', false, 'local'],
      ['t7', 'https://Img.Example.COM./a.png', true, 'img.example.com.'], ['t8', 'http://93.184.216.34/', true, '93.184.216.34'], ['t9', 'ftp://example.com/', false, 'scheme'],
      ['t10', 'http://a@example.com/', false, 'userinfo'], ['t11', 'http://[fd00::1]/', false, 'local'], ['t12', 'http://100.100.100.100/', false, 'local'],
      ['t13', 'http://172.16.0.10:3080/', false, 'local'], ['t14', 'http://0xac.0x10.0x0.0x2/', false, 'local'], ['t15', 'http://[::ffff:ac10:2]/', false, 'local'],
    ]
    for (const [id, url, okv, x] of T) {
      const t = AUD.urlTarget(url)
      if (t.ok !== okv || (okv ? t.key !== x : t.why !== x)) return `failed:${id}`
    }
    const table = { 'pub.st59.net': ['93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946'], 'mix.st59.net': ['93.184.216.34', '172.16.0.2'], 'loop.st59.net': ['127.0.0.1'], 'v6.st59.net': ['::ffff:172.16.0.10'] }
    const fam = (x) => (x.includes(':') ? 6 : 4)
    const lk = (host, o) => {
      if (host === 'hang.st59.net') return new Promise(() => {})
      const list = (table[host] ?? []).filter((x) => !o?.family || fam(x) === o.family).map((x) => ({ address: x, family: fam(x) }))
      return list.length === 0 ? Promise.reject(Object.assign(new Error('nx'), { code: 'ENOTFOUND' })) : Promise.resolve(list)
    }
    const res = AUD.lookupResolver(lk)
    const never = { setTimer: () => 1, clearTimer: () => {} }
    const soon = { setTimer: (fn) => { queueMicrotask(fn); return 1 }, clearTimer: () => {} }
    const D = [
      ['d1', 'http://pub.st59.net/', never, true, 'public-dns'], ['d2', 'http://mix.st59.net/', never, false, 'dns-local'], ['d3', 'http://loop.st59.net/', never, false, 'dns-local'],
      ['d4', 'http://v6.st59.net/', never, false, 'dns-local'], ['d5', 'http://nx.st59.net/', never, false, 'dns-error'], ['d6', 'http://hang.st59.net/', soon, false, 'dns-timeout'],
    ]
    for (const [id, url, timers, okv, why] of D) {
      const r = await AUD.resolveUrlPublic(url, res, { timeoutMs: GATE_URL_TIMEOUT_MS, ...timers })
      if (r.ok !== okv || r.why !== why) return `failed:${id}`
    }
    const H = [
      ['h1', 'http://pub.st59.net/x.png', null], ['h2', 'http://internal-proxy:8000/v1/models', WATCH_URL_HOP_TEXT.local], ['h3', 'http://mix.st59.net/', WATCH_URL_HOP_TEXT.local],
      ['h4', 'ftp://pub.st59.net/', WATCH_URL_HOP_TEXT.scheme], ['h5', 'http://nx.st59.net/', WATCH_URL_HOP_TEXT.dns], ['h6', 'http://172.16.0.10:3080/', WATCH_URL_HOP_TEXT.local],
      ['h7', 'http://93.184.216.34/', null], ['h8', 'http://u@pub.st59.net/', WATCH_URL_HOP_TEXT.odd],
    ]
    const nicNone = watchNicFrom({})
    for (const [id, url, want] of H) if ((await watchUrlHop(url, res, never, nicNone)) !== want) return `failed:${id}`
    const nicT = watchNicFrom({ eth0: [{ address: '203.0.113.7' }, { address: '2001:db8::7' }], 'vEthernet (WSL)': [{ address: '192.0.2.1', netmask: '255.255.255.0' }] })
    if (!nicT.has(watchNicKey('203.0.113.7')) || !nicT.has(watchNicKey('[2001:db8::7]')) || !nicT.has(watchNicKey('192.0.2.77')) || !nicT.has(watchNicKey('::ffff:203.0.113.7'))) return 'failed:n1'
    if (nicT.has(watchNicKey('198.51.100.1')) || nicT.has(watchNicKey('192.0.3.1')) || watchNicKey('not-an-ip') !== null) return 'failed:n2'
    if (watchNicJudge(['198.51.100.1', '203.0.113.7'], nicT) !== 'own' || watchNicJudge(['198.51.100.1'], nicT) !== 'none' || watchNicJudge(['198.51.100.1'], null) !== 'noif') return 'failed:n3'
    if ((await watchUrlHop('http://203.0.113.7/', res, never, nicT)) !== WATCH_URL_HOP_TEXT.local || (await watchUrlHop('http://pub.st59.net/', res, never, nicT)) !== null) return 'failed:n4'
    if ((await watchUrlHop('http://pub.st59.net/', res, never, null)) !== WATCH_URL_HOP_TEXT.noif) return 'failed:n5'
    const arms = new Map()
    const t0 = 1_000_000
    if (!watchUrlArmIn(arms, ' https://IMG.st59.net/a.png', t0) || !watchUrlTakeIn(arms, 'https://img.st59.net/a.png', t0 + 1) || watchUrlTakeIn(arms, 'https://img.st59.net/a.png', t0 + 2)) return 'failed:a1'
    watchUrlArmIn(arms, 'https://img.st59.net/b.png', t0)
    if (watchUrlTakeIn(arms, 'https://img.st59.net/b.png', t0 + WATCH_URL_ARM_MS + 1)) return 'failed:a2'
    const WEB = {
      'http://pub.st59.net/ok.png': [200], 'http://pub.st59.net/r1': [302, 'http://internal-proxy:8000/v1/models'], 'http://pub.st59.net/r2': [301, '/ok.png'],
      'http://pub.st59.net/r3': [307, 'http://mix.st59.net/x'], 'http://pub.st59.net/loop': [302, '/loop'],
    }
    const seen = []
    const fake = async (input, init) => {
      const u = typeof input === 'string' ? input : String(input?.url ?? input)
      seen.push(`${u} ${init?.redirect}`)
      const w = WEB[u]
      if (w === undefined) return new Response('', { status: 404 })
      return w[0] === 200 ? new Response('png', { status: 200, headers: { 'content-type': 'image/png' } }) : new Response('', { status: w[0], headers: { location: w[1] } })
    }
    const stat = { redirects: 0, redirectRefused: 0 }
    const o = { stat, dirty: () => {}, resolver: res, timers: never, own: nicNone }
    const walk = async (u) => { try { return { res: await watchUrlWalk(fake, u, { redirect: 'follow' }, u, o) } } catch (e) { return { err: String(e?.message ?? e) } } }
    let w = await walk('http://pub.st59.net/ok.png')
    if (w.res?.status !== 200 || seen.join('|') !== 'http://pub.st59.net/ok.png manual') return 'failed:w1'
    seen.length = 0
    w = await walk('http://pub.st59.net/r1')
    if (w.err !== WATCH_URL_HOP_TEXT.local || seen.some((x) => x.includes('internal-proxy'))) return 'failed:w2'
    seen.length = 0
    w = await walk('http://pub.st59.net/r2')
    if (w.res?.status !== 200 || seen.join('|') !== 'http://pub.st59.net/r2 manual|http://pub.st59.net/ok.png manual') return 'failed:w3'
    w = await walk('http://pub.st59.net/r3')
    if (w.err !== WATCH_URL_HOP_TEXT.local) return 'failed:w4'
    w = await walk('http://pub.st59.net/loop')
    if (w.err !== WATCH_URL_HOP_TEXT.many) return 'failed:w5'
    if (stat.redirects !== 8 || stat.redirectRefused !== 3) return 'failed:w6'
    return 'ok'
  }
  // 自查完马上写一次 status（她这次起来还没有一轮时）
