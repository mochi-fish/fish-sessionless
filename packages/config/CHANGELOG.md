# 改动记录

## 0.3.0

- 新导出 `fishHomeDir`、`fishSessionId`、`sameSession`：dsh-fish 的数据放在哪、她平时那条会话是哪条。dsh-fish 搬过数据目录的也找得到；会话编号带不带 `session-` 都认。几个插件以前各写一份，都没算搬家。
- `mainSession` 的 `file` 可以不写：`{ "by": "fish-home" }` 就跟着 dsh-fish 走。示例改成这样。
- `bridgeView` 不再因为一处用不上就整份当没有主人：
  - 主人没写 QQ 号（只用 Telegram 的人）：`ownerQq` 是 `'0'`，名字、功能照用；写了几个 QQ 号，只认第一个。以前都是 `owner-qq`，功能全关。
  - 名字桥没法用（带空格或标点、太长、只是代词）：叫法退回缺省，主人的号和功能照用。写了 `bridge` 段时，这样的名字以前会让整份配置作废。
  - 新增键 `notes`，写着是哪几处，桥照着写日志；会有的值见 `BRIDGE_NOTES`。
- 桥认得的叫法从最多 8 个字放宽到 24 个，很多外文名字以前用不了。空格和标点照旧不许：来信的抬头和认冒充都靠它。
- `bridgeView` 多认一个 `opts.profile`：宿主说自己跑的是哪个 profile，就用哪个，排在配置写的前面；`--profile=web` 这种写法也认了。示例删掉了 `"profile": "desktop"`，照抄它的人会让桥去错地方找别的插件。

## 0.2.0

- schema 2：在 schema 1 上加一个 `bridge` 段（桥用的：`profile`、主人的叫法 `ownerLabel`、群 `groups`、帮手模型 `helper.model`、回复器 `replier`、`privacy.blockBridgeDir`、`privateDirs`、25 个功能开关 `features`、Mem 自动存到哪一天 `memSyncedUntil`）。`SCHEMA` 改成 2，新导出 `SCHEMAS`（`[1, 2]`）。schema 1 的文件照读，`bridge` 当没有；schema 1 里写 `bridge` 算错。
- 写了 `bridge` 段时，`owner.displayName`、`companion.name` 要是桥认得的叫法（1–8 个字，没有空白、括号、引号、标点和路径符号，不能只是代词），全名、单字记号只给写了 `displayName` 的用；有一处不对整份不认。
- 新导出 `bridgeView(identity, { argv, env })`：给桥的冻结视图，键固定（`BRIDGE_VIEW_KEYS`）。主人的 qq 号不是正好一个、叫法不是桥认得的，桥这边就没有主人、功能全关。
- `bridge.memSyncedUntil`：`"YYYY-MM-DD"`（日历上真有的日子）或 `null`，视图里同名。只有它写错了不算错：当 `null`，不让整份不认、不影响有没有主人。
- 新导出 `ledgerRootOf(identity, { env, home })`：证据账的根，桥和 fish-ledger 用同一个认法（配置的 `ledgerRoot` → `FISH_LEDGER_DIR` → `~/.dsh-fish-ledger`；两样都给了又不是同一个目录就没有根）。
- 新导出 `isBridgeLabel`、`BRIDGE_FEATURES`、`DEFAULT_LEDGER_DIR`；结果多了 `schema`、`bridge` 两个键。
- `example.identity.json` 改成 schema 2（号全是编的，功能全关）。
- 文档：`proactiveChats` 写明是保留键（`@mochi-fish/fish-bridge` 0.1 不读它，主动找人只找主人的私聊）。键和格式检查都没改，已经写了它的配置照样合法。

## 0.1.0

- 第一版：schema 1（`owner`、`companion`、`proactiveChats`、`mainSession`、`ledgerRoot`），读不到或不对就当没有主人。
