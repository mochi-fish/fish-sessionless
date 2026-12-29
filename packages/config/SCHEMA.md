# 身份配置的格式（schema 2）

一份 UTF-8 的 JSON 文件，最大 64 KiB，开头的 BOM 会去掉。示例见 `example.identity.json`（全是编的）。

schema 2 = schema 1 + 一个 `bridge` 段（只有装了桥才用得上）。schema 1 的老文件照读，`bridge` 当没有；schema 1 里写 `bridge` 算错（要写就升到 2）。

**规则只有一条：有一处不对，整份就不认。** 不认的时候，结果是「没有主人」：所有来话都按别人的话算，`proactiveChats` 当空的，没有主会话。

## 顶层

| 键 | 必填 | 类型 | 说明 |
|---|---|---|---|
| `schema` | 是 | 数字 | `1` 或 `2` |
| `owner` | 是 | 对象或 `null` | 主人。写 `null` 是「这台没有主人」，不能不写 |
| `companion` | 否 | 对象 | 陪伴体。不写就是名字「大肥鱼」、没有号 |
| `proactiveChats` | 否 | 数组 | 保留键；`@mochi-fish/fish-bridge` 0.1 不读它，主动找人只找主人的私聊（见下面「`proactiveChats`」）。不写就是空的 |
| `mainSession` | 否 | 对象或 `null` | 主会话怎么认。不写就是认不出，没有哪条会话算主会话 |
| `ledgerRoot` | 否 | 字符串或 `null` | 证据账的根目录。不写就是 `null`，由用它的模块按自己的缺省定（桥和 fish-ledger 的认法见下面「证据账的根」） |
| `bridge` | 否 | 对象或 `null` | 只有 schema 2 认。桥用的设置，见下面「`bridge`」 |

每一层都可以多写一个 `"$comment": "…"`（字符串），读的时候跳过。别的认不得的键都算错。

## `owner`

| 键 | 必填 | 说明 |
|---|---|---|
| `displayName` | 否 | 给陪伴体看的字里怎么称呼主人。缺省「主人」 |
| `ids` | 是 | `{ 渠道: [号, …] }`，至少一个号 |

## `companion`

| 键 | 必填 | 说明 |
|---|---|---|
| `name` | 否 | 陪伴体的名字。缺省「大肥鱼」 |
| `ids` | 否 | `{ 渠道: [号, …] }`，陪伴体自己的号（比如连接还没报上自己的号时用） |

同一个渠道里，主人和陪伴体的号不能重。

## 名字

`displayName` 和 `name`：1–32 个字，前后不能有空白；不许有控制字符、行 / 段分隔符、改变文字方向的控制符、私用区和没分配的码位。

## 号（`ids` 里的）

号一律写成**字符串**，写成数字算错。每个渠道 1–16 个号，不能重复；渠道最多 16 个。

| 渠道 | 写法 |
|---|---|
| `qq` | 5–12 位数字，不以 0 开头 |
| `bili` | 1–20 位数字，不以 0 开头 |
| `vrc` | `usr_` 加小写的 uuid |
| `mc` | 3–16 个字母、数字或下划线 |
| 别的 | 渠道名小写字母开头，只用小写字母、数字和 `-`，最长 24；号是 1–128 个可见的 ASCII 字符（没有空格） |

## `proactiveChats`

保留键。`@mochi-fish/fish-bridge` 0.1 不读它：桥主动找人只找主人的 QQ 私聊（`private:<owner.ids.qq 里那一个号>`），配了主人就开，没有单独的开关；这里写了别的聊天，桥也不会去找。这个仓库里别的包也不读它，读它的只有本模块自己（核格式、放进结果的 `proactiveChats`）。

留着这个键，是为了已经写了它的配置照样合法。格式照样核：写错了，整份照样不认。

数组，最多 32 项，不能重复。每项 `{ "channel": 渠道, "chat": 聊天 }`：

- `qq`：`private:<号>` 或 `group:<号>`，号的写法同上。
- 别的渠道：1–128 个可见的 ASCII 字符。

## `mainSession`

两种写法，`by` 必须明写：

- `{ "by": "fish-home" }`：每次现读 dsh-fish 数据目录里 `home.json` 的 `sessionId`（dsh-fish 换会话、搬数据目录都跟着走）。要指定别的文件，加 `"file": "<路径>"`。文件读不到、不是 JSON、没有 `sessionId`，就认不出。
- `{ "by": "session-id", "id": "<会话 id>" }`：写死一条会话。1–256 个可见的 ASCII 字符。

## 路径

`mainSession.file` 和 `ledgerRoot`：绝对路径，或者 `~/` 开头（展开成家目录）。相对路径不认。`\\` 和 `//` 开头的（网络路径、设备路径）也不认。

## `bridge`（schema 2）

不写，或者写 `null`：桥的可选功能全关、`blockBridgeDir` 是 true，别的都按缺省。每一层都可以写 `$comment`，别的认不得的键都算错。写得不对的值也算错（整份不认），只有 `memSyncedUntil` 例外：写错了当没写。

| 键 | 必填 | 说明 |
|---|---|---|
| `profile` | 否 | 她的 DSH profile 名：字母或数字开头，只用字母、数字、`_` 和 `-`，最长 64。一般不用写：桥直接问宿主。问不到时才看这里，再看命令行的 `--profile`、环境变量 `DSH_PROFILE`，都没有是 `desktop` |
| `ownerLabel` | 否 | 桥给陪伴体看的字里怎么叫主人，见下表 |
| `groups` | 否 | `{ allow, example, nameTrigger }`，见下表 |
| `helper` | 否 | `{ "model": { "provider": …, "model": … } }`：帮手用的模型，两样都是 1–120 个字 |
| `replier` | 否 | 群聊回复器，写 `null` 或不写 = 不开。`{ name, nicknames, persona, baseUrl }`：`name` 必填 1–40 个字；`nicknames` 最多 200 个字、`persona` 最多 1000 个字，不写是空串；`baseUrl` 是不带用户名口令的 http(s) 网址，最长 400，不写是 `null` |
| `privacy` | 否 | `{ "blockBridgeDir": true \| false }`：她的文件工具碰不碰得到桥的状态目录。缺省 `true`（碰不到） |
| `privateDirs` | 否 | 另外不许她的文件工具碰的目录：绝对路径或 `~/` 开头，最多 32 个，重复的去掉 |
| `features` | 否 | `{ 功能名: true \| false }`，只认下面 25 个名字，不写的都是 `false` |
| `memSyncedUntil` | 否 | 聊天记录自动存进 Mem 存到哪一天（含这一天）：`"YYYY-MM-DD"`，要是日历上真有的日子；或者 `null`。桥在 Mem 那一段告诉陪伴体「只存到哪一天」时用这个日期。不写、写 `null`、写得不合格（不是字符串、格式不对、没有这一天）都当 `null`，**不算错**：不会让整份不认，也不影响桥这边有没有主人 |

### `ownerLabel`

| 键 | 说明 |
|---|---|
| `fallback` | 没写死叫法、dsh-fish 也还没认出称呼时用的叫法。缺省「主人」 |
| `fullName` | 全名（面板里「X 觉得这样表达更好」那一句用）。要先在 `owner` 里写 `displayName` |
| `marks` | 单字的冒充记号：1–16 个单字。要先在 `owner` 里写 `displayName` |
| `shownLike` | 和 `marks` 长得像、要一起当冒充记号认的单字：1–16 个。要先写 `marks` |

**写死的叫法就是 `owner.displayName`**：写了，桥一律这样叫；不写，桥照 dsh-fish 认出的称呼走，还没认出用 `fallback`。

### 叫法的规矩

写了 `bridge` 段时，`owner.displayName`、`companion.name`、`ownerLabel.fallback`、`ownerLabel.fullName` 都要是桥认得的叫法：NFC 规整以后 1–24 个字；词之间可以隔一个空格，不许有别的空白、看不见的字、各种括号和引号、`·` `:` 这类标点、路径和正则里有意思的符号；也不能正好是代词（他、她、TA、它、你、我、您）。`marks`、`shownLike` 的每个字也按这个规矩。

schema 1 的文件（或者 schema 2 没写 `bridge` 段）里，`displayName`、`name` 只按「名字」的规矩核；交给桥时不是桥认得的叫法，桥那边就用缺省的叫法（`bridgeView` 的 `notes` 里有 `owner.displayName` 或 `companion.name`），主人的号和功能照用。

### `groups`

| 键 | 说明 |
|---|---|
| `allow` | 群号的数组（字符串，写法同 qq 号），不重复，最多 200 个。不写是 `null`（没配） |
| `example` | 给陪伴体举例用的群号。写了 `allow` 就要是其中一个 |
| `nameTrigger` | 正则（不分大小写），1–400 个字，要编得过 |

### `features`

`helper`、`sts`、`mc`、`doubao`、`watch`、`wincu`、`teach`、`replier`、`qzoneRead`、`qzoneWrite`、`bilingual`、`desk`、`modelPin`、`life`、`heMark`、`vrc`、`wakeWords`、`memNarrow`、`biliHumanismOnly`、`memewikiTrim`、`changeLog`、`shadowCompare`、`dnsLimit`、`memeProbe`、`knowFirstDrop`。

其中 `dnsLimit`：桥给网址做 DNS 解析时限流、排队；`memeProbe`：梗图下载那条路定时自查一次；`knowFirstDrop`：桥给陪伴体看的「你认识的…」那一节里不写「- 第一次说话：…」那一行。账本里的「第一次说话」不可靠的部署（比如听到的话不是从一开始就在记）打开它，免得把后来才开始记的那天当成第一次。

这里决定「能不能开」；桥的运行时开关文件决定「现在开没开」，这里关着时开关文件写什么都不算。

### 桥这边什么时候算有主人

`bridgeView(loadIdentity())` 的 `ok` 只在这两样都成立时是 `true`：整份核过、`owner` 不是 `null`。不成立时桥这边没有主人（QQ 来话一律按别人的话算）、功能全关；整份核过的话，`profile`、`ledgerRoot`、`privateDirs`、`memSyncedUntil` 照配置给。

## 证据账的根

`ledgerRootOf(loadIdentity())`，桥和 fish-ledger 用同一个认法：

1. 配置写了 `ledgerRoot`：用它。环境变量 `FISH_LEDGER_DIR` 也给了、指的又不是同一个目录 → 没有根（`conflict`）。
2. 只有 `FISH_LEDGER_DIR`：绝对路径就用它。
3. 都没有：`~/.dsh-fish-ledger`。但 `DSH_HOME` 指到别处、或者设了 `DSH_FISH_HOME` 时没有缺省根（多半是测试或另一份副本）。

没有根时不写账，门照判。

## 配置文件放在哪

`loadIdentity({ file })` 给的路径优先；没给就看环境变量 `FISH_IDENTITY_FILE`。两样都没有，就是「没有主人」（`why: "no-file"`）。没有缺省位置。

配置里有真号，放在任何仓库外面。
