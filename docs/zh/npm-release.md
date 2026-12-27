# npm 发包

仓库里有十三个包发在 npm 的 `@mochi-fish/` 名下。这一篇讲怎么发：每个包的**第一次**在维护者本机发，之后配好 npm 的「可信发布者」，再发新版就推一个标签，由 GitHub Actions（`.github/workflows/release.yml`）发，不用任何令牌，自动带出处证明（provenance）。

`packages/fish-minecraft-bot` 不在这十三个里，现在不发：它要的 mineflayer 钉在 GitHub 的一个提交上，npm 上还没有带这个提交的正式版，发出去就带着 git 依赖。所以它的 `package.json` 写着 `"private": true`，`release.yml` 也不认它；等 mineflayer 发了带这个提交的正式版，把依赖改成那个版本、去掉 `private` 再发。

## 十三个包

| 标签前缀 | 目录 | npm 包 | 是什么 |
|---|---|---|---|
| `config-v` | `packages/config` | `@mochi-fish/config` | 库 |
| `ledger-core-v` | `packages/ledger-core` | `@mochi-fish/ledger-core` | 库 |
| `audience-v` | `packages/audience` | `@mochi-fish/audience` | 库 |
| `reldate-v` | `packages/reldate` | `@mochi-fish/reldate` | 库 |
| `fish-ledger-v` | `packages/fish-ledger` | `@mochi-fish/fish-ledger` | DSH 插件（依赖 `config`、`ledger-core`、`audience`） |
| `fish-pack-zh-v` | `packages/fish-pack-zh` | `@mochi-fish/fish-pack-zh` | 规则包（`prepack` 现构建 `dist/`） |
| `privacy-scan-v` | `tools/privacy-scan` | `@mochi-fish/privacy-scan` | 命令行 `privacy-scan` |
| `onebot-recorder-v` | `recorder` | `@mochi-fish/onebot-recorder` | 命令行 `onebot-recorder`、`onebot-recorder-dump` |
| `fish-bridge-v` | `packages/fish-bridge` | `@mochi-fish/fish-bridge` | DSH 插件「桥」（依赖 `config`、`audience`、`reldate`、`ledger-core`；`prepack` 现构建 `dist/fish-bridge.mjs`，并核清单里的 sha256） |
| `fish-telegram-v` | `packages/fish-telegram` | `@mochi-fish/fish-telegram` | Telegram 渠道插件（在 DSH 中配合 fish-bridge 0.2.9 起使用） |
| `fish-live-v` | `packages/fish-live` | `@mochi-fish/fish-live` | 直播插件，彩排版（弹幕、语音、舞台页、控制台、玩游戏） |
| `fish-subagent-v` | `packages/fish-subagent` | `@mochi-fish/fish-subagent` | 让她安全地用 DSH 的 subagent（依赖 `audience`） |
| `fish-skills-v` | `packages/fish-skills` | `@mochi-fish/fish-skills` | 让她自己写小技能，主人点头后才启用（依赖 `audience`） |

每个包的 `package.json` 都写了 `publishConfig.access: public`、`repository`（带 `directory`）、`files`。`repository.url` 必须一字不差是 `git+https://github.com/mochi-fish/fish-sessionless.git`：可信发布和出处证明都拿它和真正发包的仓库比，大小写不同也不认。

## 版本怎么定

- 改了包里会发出去的代码（含注释）：版本号最后一位加一。只改 `package.json` 的描述性字段、README：不加。
- `fish-ledger` 的 `dependencies` 钉的是 `config`、`ledger-core`、`audience` 的**精确版本**（`config` 从 `fish-ledger` 0.2.5 起）。这几个发了新版、`fish-ledger` 要跟，就改它的依赖版本、它自己也加一，并且先发依赖、再发 `fish-ledger`（依赖在 npm 上还没有时，装 `fish-ledger` 会失败）。
- `fish-bridge` 同样钉精确版本：`config`、`audience`、`reldate`、`ledger-core`。规矩和 `fish-ledger` 一样：依赖发了新版、桥要跟，就改它的依赖版本、它自己也加一，先发依赖再发桥。
- `fish-bridge` 改了 `src/` 里的片段，要同时改 `src/manifest.json` 里的 sha256（`scripts/build.mjs` 构建时核），构建产物的 sha 跟着变。
- DSH 装插件用 pnpm，pnpm 有「最短发布时长」：刚发出来的版本，不带版本号的 `dsh plugin add` 要过一阵（缺省一天）才会选中。急用就写精确版本。

## 第一次发（每个包一次，在维护者本机）

npm 的可信发布者只能配在**已经存在**的包上，所以每个包的第一个版本只能在本机发。

1. `@mochi-fish` 要是 npm 上的组织（在 npm 网页上建，名字就是 scope），发包的账号是组织成员、有发包权限。
2. 发之前在本机打包、解开看一遍、过隐私扫描（维护者另有一个本机发包入口做这几步并记账，不在本仓库里）。
3. 发：在包目录里 `npm publish --access public`。账号开着两步验证：用验证器 App 的账号加 `--otp <六位码>`；用通行密钥的账号，npm 会给一个网址去浏览器里确认。也可以用一枚临时的、只给这几个包写权限的细粒度令牌（发完就撤）。
4. 依赖顺序：`config`、`ledger-core`、`audience` 先于 `fish-ledger`；`config`、`ledger-core`、`audience`、`reldate` 先于 `fish-bridge`。

## 配可信发布者（每个包一次，第一次发之后）

两种做法，二选一：

- **npm 网页**：包页面 → Settings → Trusted Publisher → GitHub Actions，填
  - Organization or user：`mochi-fish`
  - Repository：`fish-sessionless`
  - Workflow filename：`release.yml`（只填文件名，带 `.yml`）
  - Environment：`npm`（`release.yml` 里的 `environment: npm`；不填也行，填了更严）
  - 允许的动作里要勾上直接发布（`npm publish`），不只是 stage。
- **命令行**（npm 11.15.0 起，账号要开两步验证）：`npm trust github @mochi-fish/<包> --repo mochi-fish/fish-sessionless --file release.yml --env npm`，再按 `npm trust --help` 打开直接发布。命令的确切写法以当时 npm 的文档为准。

配好以后：

- 新配置要在 2 天内有一次成功的可信发布，这一次发布把配置和仓库绑定下来；2 天内没发成，配置就过期，不能再用、也改不了，只能删掉重配（[npm 文档](https://docs.npmjs.com/trusted-publishers)）。所以可信发布者等到这个包真要发新版时再配，配完马上推标签；配完没有新版要发的包，过两天就得重配。绑定以后，文档没写会过期。
- 包设置 → Publishing access 选「Require two-factor authentication and disallow tokens」：之后只有可信发布（和人带两步验证）能发，令牌不能。
- 第一次发用过的临时令牌在 npm 网页或 `npm token revoke <id>` 撤掉。

## 之后发新版

1. 改版本号，合进 `main`。
2. 在 `main` 上的那个提交打标签 `<标签前缀><版本>`，比如 `fish-ledger-v0.2.5`，推上去。
3. `release.yml` 会核：标签认得出、包名是 `@mochi-fish/<短名>`、标签里的版本和 `package.json` 一样、标签指的提交在 `main` 上、npm 不低于 11.5.1；再把有 `build` 脚本的包先构建（`fish-pack-zh`、`fish-bridge`），对这个包的目录（连构建产物）跑公开规则的隐私扫描（根上 `.privacy-scan.json` 里写给这个目录的放行照用）、跑这个包的测试（`fish-bridge` 只跑 T0：这个 job 拿得到发包用的令牌，不装第三方的包）、列要发的文件，最后 `npm publish --provenance --access public`。
4. 发出去的版本删不掉（npm 只许很短时间内撤回）。发错了就发一个新版本盖过去。

## 要知道的

- `release.yml` 不碰任何 secret，权限只有 `contents: read` 和 `id-token: write`；第三方 action 按完整提交 sha 钉住，和 `ci.yml` 一样。
- 可信发布只认 GitHub 托管的运行器；fork 来的 PR 拿不到这个仓库的 OIDC 令牌，发不了包。
- 按 npm 公布的计划，能绕过两步验证的令牌以后只能 stage、不能直接发；所以长期只靠可信发布，第一次发用人带两步验证。
