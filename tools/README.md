# tools：部署和测试用的小工具

这些工具是给「大肥鱼」这类长期在线的陪伴体做部署时用的。它们不依赖某一台机器：路径、端口、名单都从参数或环境变量来，没给就用下面写的缺省值。

要求 Node 22.15 或更新。在仓库根目录用 `npm ci --prefix tools --ignore-scripts` 安装检查器依赖，版本已锁定。

## 选插件与迁移检查

`node tools/init-ledger.mjs "/absolute/path/to/identity.json"` 仅用于[首次建账](../docs/zh/plugin-migration.md#第一次建账)，和 fish-ledger 包里的 `fish-ledger-init` 是同一个。身份文件里要写明 `ledgerRoot`，主人没有 QQ 也行。只会新建目录，已有目录直接退出。旧账本迁移只运行下方的检查。

运行 `node tools/profile-check.mjs --profile desktop --dsh-version 0.3.0-rc.1`，版本按实际 Harness 替换。只读检查安装副本、启用入口、身份、工具名单和账本。不会加载插件或修改配置。用法和返回值见[迁移指南](../docs/zh/plugin-migration.md)。

跑全部测试：

```bash
cd tools && npm ci --ignore-scripts && node test/run-all.mjs
```

`run-all.mjs` 给每个测试文件挂上 `offline-guard.mjs` 和 `netguard.mjs`，测试不会连外网。

---

## console-sync.mjs：抄控制台外壳

把 [console/console.js](../console/console.js) 抄进各插件的网页脚本，`--check` 只看一不一样。见 [console/README.md](../console/README.md)。

## keeper：桌面版的维护工具

看现在跑的是哪个版本；取备份、核对、还原，再送一份到另一台机器。见 [keeper/README.md](keeper/README.md)。

## run-exclusive.mjs：重测试排队

几套全量测试同时跑、每套又开很多并发，很容易把整台机器的 CPU 打满。这个工具让它们排队。

```bash
node tools/run-exclusive.mjs <名字> [--slots N] -- <命令> [参数…]
node tools/run-exclusive.mjs suite -- node --test --test-concurrency=4 "tests/**/*.test.mjs"
```

- 同一个名字同一时间最多跑 N 套，缺省 2 套，最多 4 套。
- 拿锁之前还会数整台机器上正在跑的 `node --test`，绕过本工具直接起的也算进去。
- 本进程和起的命令都用最低优先级。
- 命令里 `--test-concurrency` 大于 4 的会改成 4。
- 退出码照传。命令起不来时退 127。
- 环境变量：
  - `RUN_EXCLUSIVE_LOCK_DIR`：锁目录，缺省是本脚本旁边的 `.locks/`。要改的话，所有人要设成同一个值，不然就各排各的队。
  - `RUN_EXCLUSIVE_POLL_MS`：等待时隔多久再看一次，缺省 15 秒。

## offline-guard.mjs：只放行回环的 fetch

预加载以后，全局 `fetch` 只放行 127.0.0.1、localhost、::1。别的地址一律不发出去，记一行，然后抛 `TypeError`。

```bash
node --import ./tools/offline-guard.mjs your-script.mjs        # Windows 上要写成 file:/// 网址
OFFLINE_GUARD_LOG=/tmp/og.log node --import ./tools/offline-guard.mjs your-script.mjs
```

日志里只记主机、路径（不带查询串）、脚本文件名和调用栈的「文件名:行:列」，不写本机目录。

## netguard.mjs：第二道出网挡板

和 `offline-guard.mjs` 一起预加载，管 `fetch` 以外的出网：undici、`node:http`/`https`、`net`/`tls` 直连、DNS 查询，都只放行回环。子进程不拦，只记下命令名。

- 日志写进 `NETGUARD_LOG`，没设就写进 `OFFLINE_GUARD_LOG`。
- 可选：`NETGUARD_DENY_LOOPBACK_PORTS="18780-18799"`（端口或区间，用逗号分开）。设了以后，这些回环端口不许连（报 `ECONNREFUSED`），也不许听（同步抛 `EACCES`）。本机有一个正在用的服务时，可以用它让测试碰不到那个服务的端口。写错格式，进程就起不来。
- 管不到：`eval: true` 的 worker 线程里不跑 `--import` 的预加载。

## scratch-guard.mjs：临时目录守卫

测试和评测工具清空、删除临时目录之前，用它确认那是自己的专用目录。

```js
import { claimScratchDir, releaseScratchDir } from './scratch-guard.mjs'
const dir = claimScratchDir(process.argv[2], { prefix: 'my-tool-', keep: [process.cwd()] })
// …用 dir…
releaseScratchDir(dir)
```

- `claimScratchDir` 只认这样的目录：在 `os.tmpdir()` 下面、名字以 `prefix` 开头、不是目录联接、不和 `keep` 里的目录重叠。目录已经存在时，必须是空的，或者里面有上一次放的记号文件 `.scratch-guard-mark`。不合格就抛错，`code` 是 `'REFUSE'`，什么都不删。
- `releaseScratchDir` 只删有记号文件的目录。
- 另外导出 `refuseByString`、`refuseByRealpath`、`forbiddenRoots`，给「只许读拷贝、不许碰原件」的工具用。
- 受保护的目录：`~/.dsh`、`~/.dsh-fish`、`DSH_HOME`、`DSH_FISH_HOME`、dsh-fish 搬家指针（`~/.dsh-fish-location.json`，或者 `DSH_FISH_LOCATION` 指的文件）里写的根目录，再加 `SCRATCH_GUARD_EXTRA_FORBIDDEN` 里用分号隔开的路径。

## proxy-ready.mjs：代理就绪判据

重启 DSH 前后，判断压缩代理 trillion-context（billion-context 的 fork；DSH 车道）是不是已经接好了。判断是只读的。DSH 刚起来就给陪伴体发消息的话，第一份请求可能被代理当成匿名会话：白跑 preflight，工具也还没登记上。这个工具就是防这个的。

```bash
node tools/proxy-ready.mjs pre-start  [--state-dir D] [--port N]
node tools/proxy-ready.mjs post-start --since <起 DSH 的时刻> [--state-dir D] [--port N] [--settle-ms 15000]
node tools/proxy-ready.mjs replay --log <代理日志的拷贝> --since <时刻> --at <时刻> [--phase pre-start|post-start]
```

- `pre-start`：旧代理有没有走干净。只读登记文件，查进程在不在。
- `post-start`：只发一次 `GET /__bili/health`（代理两个名字都答这条路径），再读登记文件和代理日志（`trillion.log`，老装法是 `bili.log`）的拷贝。日志里新旧两种前缀（`trillion: …`、`bili: …`）都认。答 health 的是哪家的代理只看它回的 `package`（`@mochi-fish/trillion-context` 记成 `trillion-context`，`billion-context` 照记；1.0.0 以前的构建和上游不带这个字段，记 `unknown`），不看版本串；`upstreamBase` 照抄。哪家都不影响判 ready。
- `replay`：只拿日志拷贝，复盘某一次重启当时会怎么判。
- 每次调用只判一次。要等的话，由调用方隔几秒再调。
- stdout 输出一行 JSON，`verdict` 是 `ready`、`wait`、`not-ready`、`timeout` 或 `error` 之一。
- 退出码：0 是 ready；1 是 not-ready 或 wait；2 是参数错；3 是超时。
- 缺省位置：
  - 状态目录照代理自己挑目录的规矩（`tools/proxy-dirs.mjs`）：`$XDG_STATE_HOME`（没设就是 `~/.local/state`）下面 `trillion-context` 在就用它；只有老装法的 `billion-context` 就用旧的；`trillion-context` 是空目录而 `billion-context` 里有东西时也用旧的。
  - 端口先读 `port-zone.json` 里的 dsh 车道，没有就用 18787。

## host-check.mjs：在真的 DSH 上试插件

从 npm 装一个指定版本的 DSH，把本仓库的插件、dsh-fish、trillion-context 和 [fish-live](https://github.com/mochi-fish/fish-live) 一起装进临时 profile，用本机的假模型跑：每个插件有没有被宿主跳过、有没有跑起来，她能不能用完一次工具，插件自己的页面打不打得开，账本记没记，重启以后能不能开直播并念出弹幕（在大会话里播、另开会话播各一场，后一场还看开播单、问本体、场记递没递到；没装 dsh-fish 时只写公开交接单播一场）。要 Node 24.22.3 或更新（DSH 自己的要求）。

```bash
node tools/host-check.mjs --dsh 0.3.0-rc.5
node tools/host-check.mjs --dsh next --plugin packages/fish-ledger
node tools/host-check.mjs --dsh next --plugin @mochi-fish/fish-live@latest
```

- `--dsh`：版本号，或 npm 上的标签（`latest`、`next`、`alpha`）。
- `--plugin`：目录、`.tgz` 或 npm 包，可以写多次。不写就是上面说的整套。目录会先跑它自己的 `prepack`，所以只填信得过的。 目录里的插件依赖自家的包时，版本号和仓库里一样就用仓库里的；要核对 npm 上装不装得到，写 `包名@latest`。
- `--beyond-range`：插件没声明支持这个版本也照样加载，用来看放宽范围行不行。
- `--host`：已经装好 DSH 的目录，省得每次下载。`--report` 把结果写成 JSON，`--keep` 留着临时目录。
- 全部通过退 0，有一项没过退 1，参数不对退 2。

它跑的是命令行版的 web profile。桌面版的外壳、真的模型、QQ、Telegram 和 B 站都没有试到。CI 每天对几个版本各跑一遍（`.github/workflows/dsh-versions.yml`）。要改 `engines.dsh` 的上限，先看它在新版本上过没过。

## combo-check.mjs：随便挑几个一起装行不行

每一种组合都用一个全新的家，照用户的装法（`dsh plugin add`）装好，除了假模型什么都不配，然后看：宿主起不起得来，每个插件在不在跑、页面打不打得开，普通会话和她各能不能聊完一轮，该给她的工具到没到她手上、用不用得了，缺了别的插件的有没有在日志里说出来。

```bash
node tools/combo-check.mjs --dsh next                                  # 单装、两两、少一个、全装，45 种
node tools/combo-check.mjs --dsh next --every                          # 全部 255 种
node tools/combo-check.mjs --dsh next --only fish+live --only bridge+telegram
node tools/combo-check.mjs --dsh next --from fish=../dsh-fish --from live=../fish-live
```

- 短名：`fish`（dsh-fish）、`trillion`、`live`、`bridge`、`ledger`、`telegram`、`subagent`、`skills`。
- 本仓库的包用仓库里的，别的从 npm 装最新版；`--from 短名=<目录、压缩包或 npm 包>` 换来源。
- 机器上没有 pnpm 时，自己装一份最新的在临时目录里用。
- `--jobs` 是同时跑几种（缺省 3）。`--host`、`--report`、`--keep` 和退出码同 host-check。

一种大约十秒。CI 在改插件时跑 45 种，每天跑一遍全部。

## model-switch-check.mjs 和 models-lib.mjs：切模型护栏

给陪伴体的会话换模型之前跑一次，看会出什么事。它算三样：

1. **摘图**：换到那条线以后，DSH 会不会按那条线的图片上限永久摘掉老图（`image/offload`，删了拿不回来）。
2. **判窗**：那边代理的判窗是多少。window 和 input 两种模式都算，并标明哪种在生效；自己架的 vLLM 这类服务另报一个「墙」。
3. **真用量**：最近一次真用量占判窗的几成。

```bash
node tools/model-switch-check.mjs <provider/model> [--hc] [--json] [--allow-no-usage]
node tools/model-switch-check.mjs --all
node tools/model-switch-check.mjs --gate <步名>      # 给上线脚本用
```

- **核准表**：照 `models.example.json` 写一份 `tools/models.json`，或者用 `MODEL_SWITCH_MODELS` 指到别处。表里写哪些模型可以给她用（`approvedForHer`）、上线步骤的名字（`steps`），以及哪些步只在某几个模型上演练过（`rehearsedFor`）。
- **读的东西**：
  - DSH 的 `profiles/desktop/cordis.patch.yml`，只取白名单里的键，不打印地址和密钥；
  - 压缩代理的配置（`trillion-context.json`，老装法是 `billion-context.json`；目录照上面同一条规矩挑，`TRILLION_CONFIG_FILE` 指了就用它）；
  - dsh-fish 的 `home.json`，用来取会话 id；
  - 会话日志和代理日志，都先拷进一个专用临时目录再读。
  - 都只读，也不打开任何 SQLite。
- **缺省位置**：DSH 目录是 `DSH_HOME`（缺省 `~/.dsh`），dsh-fish 目录是 `DSH_FISH_HOME`（缺省 `~/.dsh-fish`）。每一样都能用参数换：`--models --cordis --bc-config --session-log --proxy-log --sid --usage`。给了 `--session-log` 或 `--proxy-log`，就直接读给的文件，调用方要保证那是拷贝。
- **退出码**：同时有几样问题时，取 `PROBLEM_ORDER` 里最靠前的那一样。脚本请读 `--json` 输出里的 `problems[].code`，不要只看退出码。
  - 0：能用。
  - 4：不在表里或没批（`NOT_APPROVED`），或者这一步没在这个模型上演练过（`NOT_REHEARSED`）。
  - 5：发不出去（`CANNOT_SEND`）。
  - 1：会永久丢图（`DROPS_IMAGES`），或者离图片上限不到余量（`IMAGE_MARGIN`）。
  - 6：切回 DeepSeek 那条线会暴涨（`SURGE_BACK`）。
  - 3：用量到了截断线，或者偏高（`OVER_WINDOW`、`USAGE_HIGH`）。
  - 7：读不到真用量（`USAGE_UNKNOWN`）。
  - 2：参数不对。
- **js-yaml**：`models-lib.mjs` 用它解析 YAML。环境变量 `FISH_TOOLS_JS_YAML` 可以指到别的 js-yaml 目录。
- **算法出处**：图片上限、一档摘几张、像素预算这些数，照的是 DSH 0.2.2 的源码，`models-lib.mjs` 开头写了出处。DSH 改了这些数，这里要跟着改。

## link-check.mjs：文档链接检查

查仓库里每个 `.md` 文件的链接：相对链接指的文件在不在、`#锚点` 对不对得上标题、指向本仓库 main 分支的 GitHub 链接（`blob/main/…`、`tree/main/…`）在不在。不连网，外部链接不查。

```bash
node tools/link-check.mjs [仓库根] [--repo-url https://github.com/<组织>/<仓库>]
```

- 文件清单：在 git 仓库里用 git 的清单（跟踪的，加上没跟踪但没被 `.gitignore` 忽略的），不然自己走目录；`node_modules` 一律跳过。
- 查的链接：`[字](目标)`、`[字](<带空格的目标>)`、参考式 `[名]: 目标`、HTML 的 `href="…"`、`src="…"`。围栏代码块和行内代码里的不查。
- 锚点照 GitHub 的规则从标题算（转小写、去标点、空格换连字符、重名的加 `-1`、`-2`），也认 `<a id="…">`。只核指向 `.md` 的锚点。
- 指到仓库外面的相对链接算坏的（公开仓里不该出现）。
- `--repo-url` 缺省是 `https://github.com/mochi-fish/fish-sessionless`。
- 输出第一行是「查了几个文件、几个链接，坏的几个」，下面每个坏链接一行（文件:行号）。
- 退出码：0 没有坏链接；1 有；2 参数不对。

## 许可

MIT，见仓库根目录的 LICENSE。
