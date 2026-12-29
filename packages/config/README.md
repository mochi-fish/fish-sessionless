# @mochi-fish/config

主人和陪伴体的身份配置：谁是主人、主人在各个渠道的号、怎么称呼主人；陪伴体叫什么；主会话怎么认；证据账放在哪；装了桥时桥用的设置（schema 2 的 `bridge` 段）。

桥和 fish-ledger 都从这一份读。没有依赖，Node 22 起。

## 安装

```sh
npm install @mochi-fish/config
```

## 读不到就当没有主人

配置读不到、不是 JSON、有一处写得不对，结果都是「没有主人」：

- `speakerOf` 永远不回 `owner`，所有来话都按别人的话算；
- 认不出主会话；`proactiveChats` 当空的。

不猜写法：认不得的键、写成数字的号、相对路径，都算不对。格式见 [SCHEMA.md](SCHEMA.md)，示例见 [example.identity.json](example.identity.json)（全是编的）。

## 用法

```js
import { loadIdentity, speakerOf, ownerName, fillNames, mainSessionId } from '@mochi-fish/config'

const id = loadIdentity() // 路径从环境变量 FISH_IDENTITY_FILE 取；也可以 loadIdentity({ file })
if (!id.ok) console.warn('身份配置不认：', id.why, id.problems) // problems 只写哪一格、为什么，不带写的值

speakerOf(id, 'qq', '10001') // 'owner' | 'companion' | 'other'
fillNames('只有{owner}和{companion}在。', id) // 换成配置里的称呼
mainSessionId(id) // 主会话的 id，认不出是 null
```

| 导出 | 说明 |
|---|---|
| `loadIdentity({ file, env, home, fs })` | 读文件、核对、冻住。不抛错 |
| `parseIdentity(text, opts)`、`validateIdentity(obj, opts)` | 已经有文字或对象时用 |
| `speakerOf(id, channel, uid)`、`isOwner(…)` | 这个号是谁 |
| `ownerName(id)`、`companionName(id)`、`fillNames(text, id)` | 称呼 |
| `mainSessionId(id, { fs })` | 主会话的 id，每次现算 |
| `isIdentity(v)` | 是不是本模块造的结果 |
| `bridgeView(id, { profile, argv, env })` | 给桥的视图（见下） |
| `fishHomeDir({ dir, env, home, fs })` | dsh-fish 的数据目录，搬过家的也认。只给位置，不看在不在 |
| `fishSessionId(同上)`、`sameSession(a, b)` | 她平时那条会话的编号，每次现读，没有是空串；两个编号是不是同一条，带不带 `session-` 都认 |
| `ledgerRootOf(id, { env, home })` | 证据账的根 `{ root, why }`，桥和 fish-ledger 用同一个认法（见 SCHEMA.md「证据账的根」） |
| `isBridgeLabel(v)` | 是不是桥认得的叫法 |
| `BRIDGE_FEATURES`、`BRIDGE_VIEW_KEYS`、`SCHEMAS` | 25 个功能名、视图的键、认得的 schema |

结果是整份冻住的对象：`{ ok, why, source, problems, schema, owner, companion, proactiveChats, mainSession, ledgerRoot, bridge }`。`why` 是 `ok`、`no-file`、`bad-path`、`unreadable`、`too-large`、`not-utf8`、`not-json`、`invalid` 之一。

`proactiveChats` 是保留键：`@mochi-fish/fish-bridge` 0.1 不读它，主动找人只找主人的私聊；写了照样核格式（见 [SCHEMA.md](SCHEMA.md)「`proactiveChats`」）。

### 给桥的视图

```js
import { loadIdentity, bridgeView } from '@mochi-fish/config'

const LB_ID = bridgeView(loadIdentity())
// { ok, why, ownerQq, label, fallback, fullName, marks, shownLike, selfQq, selfName, nameTrigger, profile,
//   groups, exampleGroup, helperModel, replier, ledgerRoot, blockBridgeDir, privateDirs, features, memSyncedUntil, notes }
```

整份冻住，键固定（`BRIDGE_VIEW_KEYS`），任何输入都不抛错。`ok` 是 `false` 时（`why` 说是哪一样：`not-identity`、读文件那几种、`no-owner`）桥这边没有主人：`ownerQq` 是 `'0'`、功能全关、叫法用「主人」、`blockBridgeDir` 是 `true`；只有 `profile`、`ledgerRoot`、`privateDirs`、`memSyncedUntil` 照配置给。`memSyncedUntil` 是 `"YYYY-MM-DD"` 或 `null`（没写、写得不合格都是 `null`，写错不算错）。`label` 是 `null` 表示没写死叫法；`nameTrigger` 每次现编一个不分大小写的 `RegExp`；`groups` 是 `null` 表示没写 `allow`。`notes` 是配置认了、桥却用不上的几处（`BRIDGE_NOTES`）：主人没写 QQ 号时 `ownerQq` 也是 `'0'`，别的照用；写了几个只认第一个；名字桥没法用时叫法退回缺省。

只认本模块造出来的结果：自己拼的、拷贝过的对象交给 `speakerOf`，一律回 `other`。

## 测试

```sh
node --test "packages/config/test/*.test.mjs"
```

测试只写系统临时目录，号和名字都是编的；临时目录或被测的模块在 `~/.dsh`、`~/.dsh-fish`、`~/.dsh-fish-ledger` 下面时直接拒跑。

## 许可

MIT，见 [LICENSE](LICENSE)。
