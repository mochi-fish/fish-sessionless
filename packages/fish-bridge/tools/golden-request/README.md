# golden-request：换桥会不会改历史里旧消息的字

桥在每次请求时（`llm/stream`）会给历史里的旧消息现贴、现认几样字：桌面打字的抬头、旧局面的标记、认「这是不是她的会话」的正则……这些字不落盘，每次请求现算。所以改一个字，历史里所有这类消息送出去的字就跟着变。上下文管理按内容给消息编 id 的话（比如 trillion-context，billion-context 的 fork），结果是缓存一次性失效、盖着这些消息的折叠块也盖不住了。

落盘时写进历史的字（`route()` 写的抬头）、系统提示和工具说明里的字，改了不影响旧消息，这里只列出来，不算违规。

规矩：**换桥之前，同一份编的历史在线上那份桥和候选那份上各跑一遍，宿主存下来的历史消息送出去时必须逐字相同**。不同就先想清楚代价再换。

## 脚本

| 脚本 | 做什么 |
| --- | --- |
| `dist-golden.mjs [check\|write]` | 拿包里构建出来的 `dist/fish-bridge.mjs` 核、重出正式的黄金请求 `golden/dist-request.json`（见下面「正式的黄金请求」） |
| `run-one.mjs <桥文件> <输出 json>` | 把桥的拷贝装进假宿主，拿一份编的历史过它的 `llm/stream`，把送出去的请求记成 JSON |
| `compare.mjs <输出目录> 名字=桥文件 名字=桥文件 …` | 几份桥各跑一遍 `run-one`，第一份当基准，逐条比；写 `report.txt`、`summary.json` |
| `golden.mjs write\|check <桥文件> --golden <文件>` | 把一份桥的输出存成黄金文件；以后改了桥拿它逐字节比 |

共同的参数：`--identity <身份配置>`、`--allow-installed`（见下）。

`--identity` 缺省现写一份编的，照 `@mochi-fish/config` 0.2.0 的 SCHEMA.md：

```json
{
  "schema": 2,
  "owner": { "displayName": "兔", "ids": { "qq": ["10001"] } },
  "companion": { "name": "大肥鱼", "ids": { "qq": ["20000"] } },
  "mainSession": { "by": "fish-home", "file": "<临时目录>/fish/home.json" },
  "bridge": { "profile": "desktop", "ownerLabel": { "fallback": "兔", "fullName": "兔兔" }, "groups": { "allow": ["20000001"], "example": "20000001" }, "features": {} }
}
```

写死的叫法是 `owner.displayName`，全名是 `bridge.ownerLabel.fullName`（要先写 `displayName` 才认）。`run-one` 跑之前先用 `@mochi-fish/config` 的 `bridgeView` 核一遍，结果记在输出的 `identity`（`{ ok, why }`）：缺省那份不 ok 退 2；`--identity` 给的那份照跑（桥那边认不出 = 没有主人，记下来的是那条路）。

桥 import `@mochi-fish/*`（config、audience、reldate、ledger-core），拷进临时目录以后从那里解析不到。脚本注册 `../_lib/deps.mjs` 的解析钩子：照常解析不到时到环境变量 `FISH_DEPS_DIR`（放着 `config/`、`audience/` 这些包目录）或仓库的 `packages/` 下找。在仓库里跑不用设；别处跑设 `FISH_DEPS_DIR`。

退出码：`compare` 0 逐字相同、1 有不同；`golden check` 0 一样、1 不一样；参数错、跑不起来都是 2。

```bash
# 换桥前：线上那份当基准，和候选比
node tools/golden-request/compare.mjs /tmp/gr-out live=./live-copy.mjs next=./dist/fish-bridge.mjs

# 或者存一份黄金请求，以后每次改桥都比一下
node tools/golden-request/golden.mjs write dist/fish-bridge.mjs --golden /tmp/gr/request.json
node tools/golden-request/golden.mjs check dist/fish-bridge.mjs --golden /tmp/gr/request.json
```

## 正式的黄金请求

`golden/dist-request.json` 是拿构建出来的 `dist/fish-bridge.mjs`、缺省那份编的身份配置出的。`tools/test/test-dist-golden.mjs` 每次拿 dist 和它比。

```bash
node tools/golden-request/dist-golden.mjs check   # 比一遍（缺省）：0 一样，1 不一样（按场景、按消息列出差在哪），2 出错
node tools/golden-request/dist-golden.mjs write   # 重出：dist 变了、请求期改写确实该变时跑，一条命令覆盖旧的
```

dist 变了但 `check` 退 0，说明请求期改写没变，不用重出（黄金文件里的 `sha256` 还是旧那份 dist 的，`check` 会提一句）。`check` 退 1 时先看列出来的是哪几条：历史里旧消息的字变了（S1、S5、S8），就是这个目录开头说的代价，想清楚再重出；只是工具说明、系统提示变了，重出就行。

## 只跑拷贝

桥一起来就会在状态目录（老写法是桥文件旁边）删写 `local-bridge.*.json`。所以 `run-one` 一律把桥拷进系统临时目录下一个带记号的目录（`fish-bridge-golden-…`，里面有 `.fish-bridge-scratch`），状态目录也在那里，跑完就删；源文件只读。

- 桥文件在 `node_modules` 或 `.dsh/local-plugins` 下面（多半是装着在用的那份）时不收，要拿它当输入就加 `--allow-installed`：照样只读、只跑拷贝。
- 输出文件已经在的不覆盖，也不许写在上面那两种目录下面。
- 不读 `~/.dsh`、不读任何人的文件；`DSH_HOME`、`HOME` 这些都指到临时目录里；`fetch` 整个换成抛错（连回环也不放），只记下桥想连哪儿。

## 输出为什么能逐字节比

- 钟拨在 2030-01-01 12:00（UTC+8），每读一次走 1 毫秒：输出只跟代码路径有关，跟什么时候跑无关。
- 输出里的临时目录一律换成 `<TMP>`。
- 历史、号、人名都是编的，写死在 `run-one.mjs` 里。

同一份桥跑两遍，输出应该逐字节相同（测试里核这一条）。输出里的路径分隔符一律是 `/`，Windows 和 Linux 上出的一样。`golden check` 比的时候不看 `bridge`（文件名）和 `sha256` 两行：同一份桥换个名字、改一行注释，请求一样就算一样。

## 场景

| 场景 | 看什么 |
| --- | --- |
| S1 / S2 | 她的会话，同一份历史发两次：两次必须一样 |
| S3、S3b、S3c | 历史长了一轮；收尾的假调用先是最后一条、下一次后面多了一条：原来就在的消息变不变 |
| S4、S4b | 状态目录里放 `local-bridge.context-hide.json`（写 3 个 id），再删掉 |
| S5、S5b | provider 换成 `anthropic` |
| S6a、S6b、S6c | 她的主会话，但历史看不出是她：太短；够长但没有一条带路由抬头；同一份后面来了第一条带抬头的。主会话按编号认，三种都照样处理，S6b → S6c 原来的消息不变 |
| S7a、S7b、S7c | Mem 自动回忆：同一轮里、同一轮第二次、`turn/end` 之后。桥的回忆词表是从 profile 里装着的 nowledge 包现读的，`run-one` 在临时 profile 里放一份假的 `nowledge-mem-deepseek-harness/src/recall.js`（词表是编的小表，两个词「记忆」「之前」）|
| S8 | 长历史：连着的和零散的桌面打字夹在带抬头的消息中间 |

两份桥之间必须逐字相同的是 S1、S5、S8 的历史消息；每份桥自己的 S1 必须等于 S2。别的场景只列出来给人看。

## 测试

```bash
node --test tools/test/test-golden-request.mjs tools/test/test-dist-golden.mjs
```

`test-golden-request` 用 `tools/test/fixtures/golden/` 里的三份小桥（只给桌面打字贴抬头，叫法读身份配置的 `owner.displayName`；其中一份只差一行注释、一份抬头的字改了）。`test-dist-golden` 拿 dist 和正式的黄金请求比；没有 dist、没有黄金文件、解析不到 `@mochi-fish/config` 时跳过。
