// 第 15 条断句：从 local-bridge 里取出 splitForChat 原样跑，她今天真发过的话 + 边角情况
// 用法：node test-split.mjs <local-bridge.mjs>
import { readFileSync } from 'node:fs'
const src = readFileSync(process.argv[2], 'utf8')
const a = src.indexOf('const SPLIT_LONG'), b = src.indexOf('const splitGap')
const splitForChat = new Function(src.slice(a, b) + '; return splitForChat')()
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }
const show = (t) => { const p = splitForChat(t); console.log('  ' + JSON.stringify(t).slice(0, 60) + ' → ' + p.length + ' 条：' + p.map((x) => `「${x}」`).join(' ')); return p }

const same = (t, p) => p.join('').replace(/\s/g, '') === t.replace(/\s/g, '')
let t = '这碗汤是那家店的招牌。我照它煮一锅，能煮到你不想再喝第二口。\n\n阿周说的那句我认一半：我确实是等天快下雨的时候才想起去收那些衣服。这么说来也不勤快——得先有云，才肯动手。'
let p = show(t)
ok(p.length === 3 && same(t, p), 'a) 她的换行先拆；第二段太长再在句号后拆；字一个不差')
t = '菜单和价钱我现在就能抄，不用自己跑去店里看。做 BBQ 不行，难在两个点上：一是太慢，我烤一串肉要先翻面、再刷油，半天才熟一串。二是会烤糊。'
p = show(t)
ok(p.length === 2 && same(t, p), 'b) 一段长话按句号拆开；最后那句太短，并回前一句')
p = show('听懂了吧：一段汽笛加小狗叫的配乐，被大家剪进各种短片头里。出处连这首歌自己都说不清楚。')
ok(p.length === 2, 'c) 41 字以上才拆')
p = show('咕咕咕我听不懂，这是哪的话。')
ok(p.length === 1, 'd) 短话不拆')
p = show('嗯\n好的')
ok(p.length === 2 && p[0] === '嗯' && p[1] === '好的', 'e) 她自己换行的短话照她的意思分两条（不并回）')
p = show('他说：「你先别走。我马上就到。等我一下好不好？」然后就没动静了，我在门口站了快半个小时，最后还是自己回去了。')
ok(p.length === 1, 'f) 引号里的句号不拆（引号外只有末尾一个句号）')
p = show('我也不知道……反正就是那样了，你别问了好吗，我现在脑子很乱真的很乱，等我缓一缓再跟你说吧……好不好？')
ok(p.every((x) => !/^[…]/.test(x)), 'g) 省略号不拆成半截')
p = show('视频在这 https://www.bilibili.com/video/BV17Eap6GEeW?p=1 你看看是不是这个。我觉得挺像的，但是不确定，你再确认一下吧。')
ok(p.length === 1, 'h) 带链接的整条发')
p = show('好。好。好。好。好。好。行吧，那就这样定了，明天下午三点我们在老地方见，你别迟到，我会准时到的，真的。')
ok(p.length <= 4 && same('好。好。好。好。好。好。行吧，那就这样定了，明天下午三点我们在老地方见，你别迟到，我会准时到的，真的。', p), 'i) 拆出来太短的并回前一句，最多 4 条')
p = show('第一\n第二\n第三\n第四\n第五\n第六')
ok(p.length === 4 && p[3] === '第四\n第五\n第六', 'j) 换行超过 4 段：前 3 条照拆，剩下的接在第 4 条（换行留着）')
