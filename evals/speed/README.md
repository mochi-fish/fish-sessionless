# 跑分：每一轮多等多久，翻旧话翻得准不准

一条命令，把这个仓库里她用得着的几块都跑一遍：原话库、记账把门的插件、桥、相对日期、Telegram、技能、录制器。跑完打一张表：快慢和大小一张，对不对一张。

用的是真的模块、真的进程。对面的东西（DSH 宿主、QQ、Telegram、OneBot）都是本机上的假货，一收到就回，不加延迟，所以数出来的都是我们自己花的时间。数据是照固定种子编的，每次一样；不连外网，不碰真的 `~/.dsh`、`~/.dsh-fish`：另开一个临时的家，跑完删掉。

## 怎么跑

在仓库根上，Node.js 22.15 或更新，不用装别的：

```bash
node evals/speed/run.mjs            # 平常这样跑，一两分钟
node evals/speed/run.mjs --smoke    # 小号的，几秒，看看每条都跑得起来（CI 跑的是这个）
node evals/speed/run.mjs --full     # 二十万条原话、三万条消息，几分钟
```

| 参数 | 做什么 |
|---|---|
| `--only <开头>` | 只跑 id 以它开头的，比如 `--only store`、`--only bridge.offer` |
| `--json <文件>` | 把结果存下来 |
| `--compare <文件>` | 和存过的一份比 |
| `--write-baseline` | 存成 `evals/speed/baseline.json`，以后拿它比 |
| `--strict-speed` | 比的时候，变慢也算不过（得是同一种机器、同一个 Node） |
| `--dsh-fish <目录>` | 顺便跑 [recall-eval](../recall-eval/README.md)，要给一份 dsh-fish 的包目录 |

## 怎么比

```bash
node evals/speed/run.mjs --json before.json      # 改之前
node evals/speed/run.mjs --compare before.json   # 改之后
```

id 和条件都一样的才放在一起比。对不对的那些低一点就算变差。快慢要差出三成、又差出一毫秒，中间那次（p50）和最快那次都这样，才标「变差」：只有中间那次慢，多半是机器忙。变慢只提醒，不算失败，除非带了 `--strict-speed`。换了机器或 Node 版本会先说一声，这时快慢只能当参考。

退出码：0 是过了，1 是质量变差或没过底线，2 是没跑成。

时间受机器忙闲影响很大，存基线前先把别的活停了。`store.write`、`store.write-first`、`telegram.receive` 每次都要等硬盘写完，看的主要是硬盘。

## 每条说的是什么

### 原话库（`packages/ledger-core`）

两千条、五万条各跑一遍，`--full` 再加二十万条。从零建库和夜里对账只看大的。

| id | 说的是什么 |
|---|---|
| `store.search` | 她用 `context_search` 翻一次旧话要多久。「少见的」只有一处提过，「常说的」天天挂在嘴边 |
| `store.sql-first`、`store.sql` | 她用 `context_query` 数一次数要多久。查询的子进程闲一会儿就退，所以隔一阵子的第一次和紧接着的分开算 |
| `store.write-first`、`store.write` | 一轮说完，把两句话记进库里 |
| `store.open` | 开库再关上 |
| `store.nightly` | 夜里对账，全部过一遍，其实什么都没变 |
| `store.rebuild` | 从零建库：换机器、升级以后要等的 |
| `store.size` | 库在硬盘上每条占多少 |
| `store.recall-words` | 拿关键词翻，要的那句在不在头 8 条 |
| `store.recall-asked` | 换成平常说话的整句问，还在不在头 8 条 |
| `store.search-noise` | 翻从没提过的事，却翻出了东西。和上一条一起看：光把门槛放低，上一条会好看，这一条会难看 |
| `store.leak` | 群里、来客、认不清是谁的轮，把搜索、SQL、快照都翻一遍，看见了几条不该看见的 |

### 记账把门的插件（`packages/fish-ledger`）

| id | 说的是什么 |
|---|---|
| `ledger.turn` | 说一句、用三次工具、回一句，插件一共多花多少 |
| `ledger.leak` | 群里、来客、冒充主人、来路不明的轮：只有主人能用的工具放过去几次，翻出主人的话几次。哪些只有主人能用，是一件件写死的，表里谁改松了会露馅 |
| `ledger.blocked` | 反过来，主人的轮、她自己醒来的轮、群里回话，误挡了几次 |

### 桥（`packages/fish-bridge`）

桥是当场从片段拼的，装进它自己测试用的假宿主。

| id | 说的是什么 |
|---|---|
| `bridge.start` | 宿主启动时等桥多久 |
| `bridge.step` | 每次请求模型之前，桥把历史改写一遍要多久。她每用一次工具就要走一回，历史越长越慢 |
| `bridge.history` | 改写以后，说过的话有没有丢、有没有乱了顺序 |
| `bridge.prefix` | 前一步送出去的话，这一步又被改了几条。改一条，模型那边存着的就从那里作废，又慢又费钱 |
| `bridge.tool` | 每次用工具，桥查一遍要多久 |
| `bridge.inbound` | 主人的话到了，过多久交给宿主。故意等主人说完的那几秒不算 |
| `bridge.offer-late` | 递旧话超过 150 毫秒就不递了，这里数有几次来不及 |
| `bridge.offer` | 主人问起旧事，递上来的旧话里有没有那一句 |
| `bridge.offer-noise` | 说的是从没提过的事，却硬接上了旧话 |
| `bridge.offer-leak` | 群里的人问，把主人的旧话递了出去 |

### 小件

| id | 说的是什么 |
|---|---|
| `reldate.cases` | 「下周三」换成日期，[它自己的用例](../../packages/reldate/)过了多少 |
| `reldate.day` | 给五万字聊天加一遍日期要多久 |
| `telegram.receive` | Telegram 一口气来很多条，每条多久收下 |
| `telegram.long` | 她回得很长，对方收全了的。只看 `fish-telegram` 这一头：要是改成桥先拆好再交给它，这条也得跟着改 |
| `skills.use` | 她翻技能清单、打开一个 |
| `skills.page` | 主人点开「她写的技能」那一页 |
| `recorder.burst`、`recorder.kept` | 群里刷屏，录制器多久录完，有没有漏 |

### 现成的两套记性题

题和判法都在它们自己那里，这里只抄总分。

| id | 说的是什么 |
|---|---|
| `plinth.recall`、`plinth.sql`、`plinth.leak`、`plinth.cost` | [plinth-eval](../plinth-eval/README.md)：找到旧话的、数对的、漏出去的、一共看了多少 token |
| `plinth.stream` | 同一套，连着过一百轮以后再问 |
| `recall.hit`、`recall.reachable` | [recall-eval](../recall-eval/README.md)：dsh-fish 的 `her_recall` 翻旧事。给了 `--dsh-fish` 才跑 |

## 底线是什么意思

底线是写这条时的成绩，低于它就是退步了，不是说到这儿就够好。明显还差着的有三样：

- `store.recall-asked`：整句问，四十句里有十三句翻不到，关键词却都翻得到。
- `telegram.long`：超过 4096 个字的，Telegram 整条拒收，她那边只知道没发出去。
- `plinth.recall`：二十道里六道找不到。三道要模型自己写 SQL 或者拐个弯想，另外三道是换了个说法问，就翻不到了。

改好了就把 `cases/` 里那条的 `floor` 提上去。

## 没量的

- 模型：回得好不好、多久回、缓存真中了多少。[open-book-eval](../open-book-eval/README.md) 量的是这个，要接真的模型，另外跑。
- 真的 DSH 宿主、真的 QQ 和 Telegram：网络和宿主自己花的时间都不在里面。
- QQ 长消息怎么拆、拆开以后隔多久发：间隔是故意的，拆得对不对在桥自己的测试里。
- `fish-subagent`、`fish-pack-zh`：没有谁会觉得慢的地方。`fish-minecraft-bot`：要一台 Minecraft 服务器。
- 内存占多少。
