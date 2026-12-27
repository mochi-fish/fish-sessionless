# packages

这里是几个可以单独用的小包。许可都是 MIT。除了 `fish-minecraft-bot`（要 mineflayer，现在不发 npm），都只用 Node 内置模块（Node 22 起），都以 `@mochi-fish/` 名下的 npm 包发布（发包流程见 [docs/zh/npm-release.md](../docs/zh/npm-release.md)）。

| npm 包 | 版本 | 在不在 | 做什么 |
|---|---|---|---|
| [`@mochi-fish/config`](config/) | 0.2.0 | 在 | 身份配置：谁是主人、主人在各渠道的号和称呼，陪伴体叫什么（缺省「大肥鱼」），可以主动开口的聊天，主会话怎么认，证据账放在哪；schema 2 多一个桥用的 `bridge` 段（`bridgeView` 给桥一份固定形状的视图，`ledgerRootOf` 定证据账根）。读不到或者写得不对，就当没有主人 |
| [`@mochi-fish/fish-pack-zh`](fish-pack-zh/) | 0.4.2 | 在 | 压缩代理的中文养成向规则包（消融精简版）：摘要写读规则、两档催压提示与 `compress` / `decompress` / `search_context` 中文说明；npm 包里带缺省称呼构建好的 `dist/`，换称呼用 `build.mjs --out` |
| [`@mochi-fish/reldate`](reldate/) | 0.3.0 | 在 | 中文相对日期内联注记（`RELDATE_VERSION = '3'`）：纯整数日历、确定性语境跳过与事件真实发生时刻锚点换算 |
| [`@mochi-fish/ledger-core`](ledger-core/) | 0.2.5 | 在 | 证据账的核心：只追加的 JSONL 账本、写者锁、半行修复；号和聊天只记带密钥的假名，不存正文；判断一条消息是谁说的、谁能看（主人规范角色键 `'owner'`；读旧账时旧别名认作 `'owner'`） |
| [`@mochi-fish/audience`](audience/) | 1.4.8 | 在 | 这一轮在场的都有谁，以及群聊、来客那几轮哪些工具能用（图名表只收结构化附件；含先经 DNS 解析 A/AAAA 再判公网的 `url-public` 与 `qq` 操作行，规范键 `'owner'` 兼容旧别名）。纯函数，不读写盘 |
| [`@mochi-fish/fish-ledger`](fish-ledger/) | 0.2.14 | 在 | DSH 插件（`dsh plugin --profile <名字> add @mochi-fish/fish-ledger`；没配账本根时不写文件、门不挡；和桥一起装时按同一份身份配置定根、门按线上算）：从宿主的会话事件记账，并在工具调用前后执行 `audience` 把门、`url-public` 解析核验、单调撤回墓碑遮罩与内生 `readers <= currentAudience` 过滤 |
| [`@mochi-fish/fish-bridge`](fish-bridge/) | 0.2.12 | 在 | DSH 插件「桥」（`dsh plugin --profile <名字> add @mochi-fish/fish-bridge`，再在 profile 的 `cordis.patch.yml` 里手加一行 insert）：所有渠道进她一条会话、标作者、防抖、门的桥这一侧、证据账、网址先解析再判、撤回墓碑、请求期改写；审批面板同包。功能开关全部缺省关；没配身份配置时没有主人、门按 `enforce`。源是片段（`src/`），发的是 `scripts/build.mjs` 拼好的单文件 |
| [`@mochi-fish/fish-telegram`](fish-telegram/) | 0.1.4 | 在 | Telegram 私聊与白名单群，共用她的主会话。需要启用 fish-bridge 0.2.9 或以上版本。 |
| [`@mochi-fish/fish-minecraft-bot`](fish-minecraft-bot/) | 0.1.0 | 在（不发 npm） | 桥的「我的世界」用的机器人进程（mineflayer）：只对本机开带口令的接口，由桥按配置起它。mineflayer 钉在 GitHub 的一个提交上，等 mineflayer 发了带这个提交的正式版再发 npm |
| [`@mochi-fish/fish-live`](fish-live/) | 0.1.2 | 在 | DSH 插件「直播」，彩排版：单独的直播会话（主会话的私聊不进去）、弹幕导演、语音队列、给 OBS 用的舞台页、本机控制台；能一边播一边玩 Minecraft 或 RimWorld |
| [`@mochi-fish/fish-subagent`](fish-subagent/) | 0.1.1 | 在 | DSH 插件：让她安全地用 DSH 自带的 subagent。分出去的只能看、不带她的身份，带回来的写明是转述，弹幕和群友引起的那几轮派不了活。要 DSH 0.4 起 |
| [`@mochi-fish/fish-skills`](fish-skills/) | 0.1.0 | 在 | DSH 插件：让她自己写小技能，主人在 DSH「设置」里看过、点了启用才能用。没点过头的在 DSH 里看不见，点过头的只认点头那一刻的内容。要 DSH 0.4 起 |

## 它们怎么连

```
              身份配置（JSON，放在仓库外面）
                        │ config 读、核对、冻住
        ┌───────────────┼────────────────┐
        ▼               ▼                ▼
      桥            fish-ledger        （以后别的模块）
  fish-bridge       DSH 插件
        │               │
        │  audience：这一轮谁在场、哪些工具能用
        │  ledger-core：写证据账、算假名
        │  reldate：翻旧话时按事件时刻附相对日期注记
        ▼               ▼
            证据账根目录（ledgerRoot）
```

- 桥和 `fish-ledger` 各自判一遍、各自记账，两边对不上时往严里错。
- 身份只有一个来源：主人的号、称呼都从 `config` 来，代码里不写死；公开模块里主人的角色与读者键统一写 `'owner'`（读取开关或旧状态时兼容旧别名）。
- 桥（`fish-bridge`）按 npm 依赖钉精确版本 import `config`、`audience`、`reldate`、`ledger-core`；`fish-ledger` 动态载入 `ledger-core` 与 `audience`：先看环境变量，再看本地插件的 `fish-ledger-core/`，再按 npm 包名解析，最后看仓库里的同级包目录（见 [fish-ledger 的 README](fish-ledger/README.md)）。
- 仓库里另有两个命令行工具也发 npm：`@mochi-fish/privacy-scan`（[`tools/privacy-scan`](../tools/privacy-scan/)）、`@mochi-fish/onebot-recorder`（[`recorder/`](../recorder/)）。

## 约定

- 读不到配置、核不过、模块版本对不上，一律往严里错：没有主人，别人的话照别人的算，门照挡。
- 测试一律用编的号（见 `tools/privacy-scan/fake-ids.json`）和编的句子；测试的临时目录或被测的模块在 `~/.dsh`、`~/.dsh-fish`、`~/.dsh-fish-ledger` 下面时直接拒跑。
- 跑某个包的测试：`node --test "packages/<包>/test/*.test.mjs"`（`fish-pack-zh` 用 `node packages/fish-pack-zh/test/test-pack.mjs`，`reldate` 用 `node packages/reldate/test-reldate.mjs`，`fish-bridge` 在它的目录里 `npm run build && npm test`，`fish-minecraft-bot` 用 `node --test packages/fish-minecraft-bot/test/test-*.mjs`，假的 mineflayer 在它的测试目录里，不用装依赖）。
