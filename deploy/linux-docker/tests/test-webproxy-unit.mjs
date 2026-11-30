#!/usr/bin/env node
// test-webproxy-unit.mjs [<fish-webproxy.mjs 的路径>] —— 只测出网代理的纯函数（地址分类、主机名、CONNECT 目标、DNS 报文、配置），不开任何口。
// 打印 PASS / FAIL，最后一行 UNIT <过>/<总> FAILED=<n>；有不过的退 1。
// 内网地址都现拼（A(10, 0, 0, 1) 这样），源码里不写字面量。
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'

const P = process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'image', 'bin', 'fish-webproxy.mjs')
const m = await import(pathToFileURL(P).href)
let n = 0
let bad = 0
const ok = (c, what) => { n++; if (!c) bad++; console.log(`${c ? 'PASS' : 'FAIL'} ${what}`) }
const A = (...a) => a.join('.')

// ---- 地址分类：拒的每一类（各段的头尾） ----
const denied = [
  [A(0, 0, 0, 0), 'this-network'], [A(0, 1, 2, 3), 'this-network'],
  [A(10, 0, 0, 1), 'private'], [A(10, 255, 255, 254), 'private'],
  [A(100, 64, 0, 0), 'cgnat-tailnet'], [A(100, 64, 0, 1), 'cgnat-tailnet'], [A(100, 100, 100, 100), 'cgnat-tailnet'], [A(100, 127, 255, 255), 'cgnat-tailnet'],
  [A(127, 0, 0, 1), 'loopback'], [A(127, 255, 0, 9), 'loopback'],
  ['169.254.169.254', 'link-local'], [A(169, 254, 0, 1), 'link-local'],
  [A(172, 16, 0, 1), 'private-docker'], [A(172, 17, 0, 2), 'private-docker'], [A(172, 31, 255, 254), 'private-docker'],
  [A(192, 0, 0, 9), 'ietf-protocol'], [A(192, 0, 2, 1), 'documentation'], [A(192, 88, 99, 1), '6to4-relay'],
  [A(192, 168, 0, 1), 'private-lan'], [A(192, 168, 255, 254), 'private-lan'],
  [A(198, 18, 0, 1), 'benchmark'], [A(198, 19, 255, 1), 'benchmark'], [A(198, 51, 100, 7), 'documentation'], [A(203, 0, 113, 9), 'documentation'],
  [A(224, 0, 0, 251), 'multicast'], [A(239, 255, 255, 250), 'multicast'], [A(240, 0, 0, 1), 'reserved-broadcast'], [A(255, 255, 255, 255), 'reserved-broadcast'],
]
for (const [ip, why] of denied) ok(m.classifyV4(ip) === why, `拒 ${ip}（${why}），实际 ${m.classifyV4(ip)}`)
// 紧挨着各段外面的地址是公网
const allowed = [
  A(1, 1, 1, 1), A(8, 8, 8, 8), A(93, 184, 215, 14), A(11, 0, 0, 1), A(9, 255, 255, 255),
  A(100, 63, 255, 255), A(100, 128, 0, 0), A(172, 15, 255, 255), A(172, 32, 0, 0),
  A(192, 167, 255, 255), A(192, 169, 0, 0), A(169, 253, 1, 1), A(198, 17, 255, 255), A(198, 20, 0, 1), A(223, 255, 255, 254),
]
for (const ip of allowed) ok(m.classifyV4(ip) === null, `放 ${ip}（公网），实际 ${m.classifyV4(ip)}`)
const LOOP_INT = String(0x7f000001)
for (const s of ['127.1', '0x7f.0.0.1', LOOP_INT, '::1', '1.2.3', '01.2.3.4', '1.2.3.4 ', ''])
  ok(m.classifyV4(s) === 'not-ipv4', `不是严格的点分 IPv4 就不当地址：${JSON.stringify(s)}`)
const extra = [{ ...m.parseCidr(A(203, 0, 114, 7) + '/32'), why: 'own-public-ip' }]
ok(m.classifyV4(A(203, 0, 114, 7), extra) === 'own-public-ip', '另加的段（自家公网地址）也拒')
ok(m.classifyV4(A(203, 0, 114, 8), extra) === null, '另加的段只拒它自己')

// ---- 主机名 ----
for (const h of ['cdn.example.com', 'img.example.net', 'example.com.', 'a_b.example.com', 'xn--fiq228c.com', '7.example.net'])
  ok(m.checkHostname(h).name !== undefined, `名字可以：${h}`)
for (const [h, why] of [[LOOP_INT, 'numeric-host'], ['0x7f.1', 'numeric-host'], ['127.1', 'numeric-host'], ['1.2.3', 'numeric-host'], ['foo.0x10', 'numeric-host'],
  ['-bad.com', 'bad-hostname'], ['bad-.com', 'bad-hostname'], ['a..b', 'bad-hostname'], ['', 'bad-hostname'], ['exa mple.com', 'bad-hostname'],
  ['ex%41mple.com', 'bad-hostname'], ['a'.repeat(64) + '.com', 'bad-hostname'], ['例子.com', 'bad-hostname']])
  ok(m.checkHostname(h).err === why, `名字拒：${JSON.stringify(h).slice(0, 40)} → ${why}（实际 ${m.checkHostname(h).err}）`)

// ---- CONNECT 目标 ----
ok(JSON.stringify(m.parseAuthority('example.com:443')) === '{"host":"example.com","port":443}', 'CONNECT example.com:443')
ok(m.parseAuthority('[::1]:443').err === 'ipv6-not-supported', 'CONNECT [::1]:443 拒')
ok(m.parseAuthority('::ffff:127.0.0.1:443').err === 'ipv6-not-supported', 'CONNECT ::ffff:127.0.0.1:443 拒')
ok(m.parseAuthority('example.com').err === 'bad-authority', 'CONNECT 没端口拒')
ok(m.parseAuthority('example.com:0').err === 'bad-port', 'CONNECT 端口 0 拒')
ok(m.parseAuthority('example.com:' + String(65535 + 1)).err === 'bad-port', 'CONNECT 端口超过 65535 拒')
ok(m.parseAuthority('example.com:44x').err === 'bad-port', 'CONNECT 端口带字母拒')

// ---- DNS 报文 ----
const q = (name, qtype = 1, flags = 0x0100, qd = 1) => {
  const labels = name ? name.split('.').map((l) => Buffer.concat([Buffer.from([Buffer.byteLength(l, 'latin1')]), Buffer.from(l, 'latin1')])) : []
  const h = Buffer.alloc(12); h.writeUInt16BE(0x1234, 0); h.writeUInt16BE(flags, 2); h.writeUInt16BE(qd, 4)
  const t = Buffer.alloc(4); t.writeUInt16BE(qtype, 0); t.writeUInt16BE(1, 2)
  return Buffer.concat([h, ...labels, Buffer.from([0]), t])
}
const pq = m.parseDnsQuery(q('Cdn.Example.COM'))
ok(pq.name === 'cdn.example.com' && pq.qtype === 1 && pq.qclass === 1 && pq.id === 0x1234 && pq.rd === 1, 'DNS 解出问题（转小写）')
ok(m.parseDnsQuery(q('a.com', 1, 0x8100)).drop === true, 'DNS 回包当问题来：丢')
ok(m.parseDnsQuery(q('a.com', 1, 0x2900)).rcode === 4, 'DNS opcode 不是 QUERY：NOTIMP')
ok(m.parseDnsQuery(q('a.com', 1, 0x0100, 2)).rcode === 1, 'DNS 问两个：FORMERR')
const ptr = Buffer.concat([q('a.com').subarray(0, 12), Buffer.from([0xc0, 0x0c, 0, 1, 0, 1])])
ok(m.parseDnsQuery(ptr).err === 'pointer', 'DNS 问题里有压缩指针：拒')
ok(m.parseDnsQuery(q('a b.com')).rcode === 5, 'DNS 名字里有空格：REFUSED')
ok(m.parseDnsQuery(Buffer.alloc(5)).err === 'short', 'DNS 太短：丢')
const r = m.buildDnsResponse({ id: 0x1234, rd: 1, question: pq.question, rcode: 0, answers: ['1.2.3.4', '5.6.7.8'], ttl: 30 })
ok(r.readUInt16BE(0) === 0x1234 && (r.readUInt16BE(2) & 0x8000) && (r.readUInt16BE(2) & 0xf) === 0 && r.readUInt16BE(6) === 2, 'DNS 回包：id、QR、两条答案')
ok(r.subarray(r.length - 4).equals(Buffer.from([5, 6, 7, 8])), 'DNS 回包：第二条答案的地址')
const nx = m.buildDnsResponse({ id: 7, rd: 1, question: pq.question, rcode: 3 })
ok((nx.readUInt16BE(2) & 0xf) === 3 && nx.readUInt16BE(6) === 0, 'DNS NXDOMAIN 回包没有答案')

// ---- 配置 ----
const good = { listen: { host: A(198, 51, 100, 3), port: 3128 }, dns: { host: A(198, 51, 100, 3), port: 53 }, allowFrom: [A(198, 51, 100, 10)] }
const c = m.loadConfig(JSON.stringify(good))
ok([...c.connectPorts].join(',') === '80,443,8080,8443' && [...c.httpPorts].join(',') === '80,8080' && [...c.httpMethods].join(',') === 'GET,HEAD', '配置缺省：CONNECT 80/443/8080/8443，http 80/8080，GET/HEAD')
const throws = (o, what) => { let t = false; try { m.loadConfig(JSON.stringify(o)) } catch { t = true } ok(t, `配置拒：${what}`) }
throws({ ...good, extra: 1 }, '不认识的键')
throws({ ...good, allowFrom: [] }, 'allowFrom 空')
throws({ ...good, allowFrom: ['0.0.0.0/0'] }, 'allowFrom 写段')
throws({ ...good, listen: { host: '0.0.0.0x', port: 3128 } }, 'listen.host 不是地址')
throws({ ...good, httpMethods: ['GET', 'CONNECT'] }, 'httpMethods 带 CONNECT')
throws({ ...good, denyCidrs: [A(10, 0, 0, 0) + '/33'] }, 'denyCidrs 写错')
throws({ ...good, wanSelf: { enabled: true, resolver: A(192, 168, 0, 1) } }, 'wanSelf.resolver 是内网')
// compose.yaml 里那份配置的写法（denyCidrs 空、wanSelf 开着）要认
const live = m.loadConfig(JSON.stringify({ ...good, connectPorts: [80, 443, 8080, 8443], httpPorts: [80, 8080], httpMethods: ['GET', 'HEAD'], denyCidrs: [],
  wanSelf: { enabled: true, everyS: 600, retryS: 30, resolver: '208.67.222.222', name: 'myip.opendns.com' },
  limits: { maxConns: 64, connectTimeoutMs: 10000, idleTimeoutMs: 120000, tunnelMaxMs: 900000, headersTimeoutMs: 15000, maxAddrs: 3 } }))
ok(live.wanSelf.enabled === true && live.denyCidrs.length === 0 && live.limits.maxConns === 64, 'compose.yaml 那份配置认得')

console.log(`UNIT ${n - bad}/${n} FAILED=${bad}`)
process.exit(bad ? 1 : 0)
