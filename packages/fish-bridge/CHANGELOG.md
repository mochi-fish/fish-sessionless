# 改动记录

## 0.2.4

- 群信箱跳过全角或半角括号开头的备注。写错的字段仍按原行号提示。启动及切换名字词或排除名单设置后刷新回执，规则没变就不重复归档。

## 0.2.3

- `im_send` 的说明补上回戳条件。没有可用的 QQ 戳一戳通知时，回执明确写出没回戳、没发文字。私聊仍限主人，群聊仍只看本群。

## 0.2.2

- 适配 DSH 0.3.0，补列核过的 0.2.1-rc.4。压缩器可选装，启动时已创建的主会话也能拿到桥的上下文。
- 图片按真实路径检查。混合轮不开放私人媒体目录或别的聊天的旧图，拒绝时说明当前受众和何时能再看。

- 路径门给 `read_image` 开一个口子：dsh-fish 把视频拼图和主人从 QQ 发来的图写在 `<状态根>/media`，以前整片按「家目录以外」挡住，她看图收到「这个文件不对你开放」。现在只放 `read_image` 读这个目录下面的文件；同一目录用 `read` / `grep` / `glob` 读照旧拒，目录本身也不开，有别人在场的那几轮照旧不开。

## 0.2.1

- 压缩提醒门槛抬升至 `150K`（`DIRECTORY_NUDGE_TOKENS = 150_000`），仅当主会话最近输入达到 `150,000` tokens 时才在叫醒/夜间轮附带压缩提醒。
- 夜间整理轮（`60s` 超时预算）任务互斥：当 `local-bridge.nightly-signals.json` 提供有效对照证据（`nightEv.text !== ''`）且主会话 `lastMainInputTokens < 190_000` 时压掉压缩提醒，避免同一轮同时触发状态漂移查证与压缩提醒。
- 答前递旧话（`offer`）防检索劫持：在 `offerMaybePick` 分词前先剥除围栏代码块（```` ```...``` ```` / `~~~...~~~`）、URL（`https?://\S+`）与多行 `>` 引用块，并稳妥封顶 `OFFER_MAX_SNIPPETS`（最多 `3` 条，含可选关联线索卡时同样不超限）。
- 接入 Plinth 上下文引擎：支持 `fact.db` FTS5 索引检索、隐性指代与短追问状态锚点（`stateAnchors`）、前缀缓存安全的 `local-bridge:fact-map`、`32` 字节 `fact-hmac.key` 私聊假名通道、`turn/end` 增量同步及插件卸载 `ctx.effect` 回收 SQL 子进程。
- `dependencies` 钉 `@mochi-fish/ledger-core@0.2.1`、`@mochi-fish/audience@1.4.5`、`@mochi-fish/config@0.2.0`、`@mochi-fish/reldate@0.3.0`。

## 0.2.0

- DSH 稳定版 `>=0.2.2-rc.5 <0.3.0-0` 即可安装；审批面板在 rc.5 上改由桥自己调宿主 `connection.admit` 鉴权。
- 兼容 `dsh-fish` 1.1.x–1.3.0 与 `dsh-onebot-qq` 0.10.0–0.11.x 新格式。
