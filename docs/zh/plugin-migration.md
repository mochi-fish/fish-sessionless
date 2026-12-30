# 换过来：旧装法、旧数据、建账和自检

第一次装、想知道挑哪几个，看[选插件](plugins.md)。这一页给已经在用的人：换包名、换压缩器、搬数据目录、建账本、检查装得对不对。

先看你在哪个 DSH profile 里聊天。桌面版用 `desktop`，安装和检查都用它自己那份命令行。桌面应用的版本、它内置的 Harness 版本和电脑上另装的 `dsh` 版本可能不同。只在桌面用时，不必为了消除可选项的提示去装 QQ、向量库或回复器。

桥和账本都单独支持 Intel Mac nightly 曾发布的 `0.2.1-rc.4`。核对过的是那个桌面包里的宿主 JavaScript 和同版本 npm 包，没在真的 macOS 上跑过。切换更新通道后再检查一次，同名通道在不同平台上可能给出不同版本。

## 已经有一只，先保住她的家

1. 记下正在用的 profile、主会话编号、插件来源和版本。停掉正在使用这些目录的宿主和代理。备份 DSH 的 profile、全局补丁和会话，dsh-fish 数据根及 `~/.dsh-fish-location.json`（如有），身份文件、桥的状态目录和**完整账本**。压缩代理的配置、状态和数据目录也一起留着，核对 XDG 自定义路径及旧的 `billion-context` 目录。
2. 新 profile 只隔开插件列表。测试副本还得使用独立的家、会话、身份、账本和代理目录，先断开真实收发。不要让两套进程同时接同一个账号或写同一份数据。
3. 找出 profile 与全局的 `cordis.patch.yml`。旧的按路径加载、`local-bridge`、裸包名 `dsh-fish` 和新包可能指向相同功能。换包时只留一个启用入口，把旧参数合并到保留的那项。原来的数据目录留到验证结束。
4. 从 billion-context 换到 trillion-context，先留好旧库，在副本里核对历史读取。一个 profile 只启用一套压缩器，两套都要用就分 profile。别把旧库覆盖到已经产生新记录的库上。
5. 外部记忆接管时，先核对原后端还可读取，再切换。日常记忆后端与本体保留的判断、规矩和未决事项可以并存。若发现重复，先看同一轮第一步和工具返回后的来源。主干已修复第二步才补入线索的问题，切换后端不必清空她的判断。迁移中断时从本体的迁移页面恢复，别手工改事务文件。

### 换压缩器时，把旧的加载项一起移走

只写 `disabled: true` 停用 `bili-native` 会留下 `bili-compaction-gate` 和预设里的 `biliBasicCompactionPolicy`。两套都在时，加载顺序会改变预设等待哪个服务。先备份，移除旧 bundle，再查 profile 和全局补丁有没有旧的 `insert` 或 `inject`。用旧路径加载时，还要核对 `bili-native` 这个 id。

保留 trillion 时，`trillion-context-compaction-gate` 要跟着它的 bundle 加载。单独关掉这个 gate 可能让预设一直等待。手写补丁里的 `inject` 会整体替换原来的列表，需要合并保留 `trillionBasicCompactionPolicy` 和你自己的依赖。卸载时移走整个 bundle 和它留下的手写依赖，把其他插件的条目保留。

### 从旧包名迁移

遇到 `dsh-fish` 和 `@ssamurias/dsh-fish` 时，先看 `package.json` 的 `dependencies`、`dsh.profile.bundles` 和手写补丁。旧名可能指向自己维护的 `file:` 或 `link:` 版本。把原安装包或源码也备份好，比较本地改动后再换。不要把另一个同名入口直接加在旁边。

用隔离副本先核对要升级到的宿主版本，再在停机时换包。换完只保留选中包的依赖和 bundle，核对原来的数据根、工具名单、主会话和自己的便条。旧包名和新包名可能插入相同的 `id`。宿主升级时跳过一个入口，降级后它又会生效。

`compatibility.json` 里已有的有效豁免只对应一个精确包名、包版本和宿主版本。检查器会提示匹配情况，不会替你写入豁免。被允许加载也需要试运行。先选支持目标版本的包。

## 只装选中的包

桌面版先打开一次，等 `desktop` 配置建好后完全退出。桌面版和 npm 版可能都叫 `dsh`。遇到 `managed exclusively by the Electron application`，请切回桌面安装目录里的命令。Windows PowerShell 可以这样确认入口和内置宿主版本，安装位置按实际替换。

```powershell
$dsh = Join-Path $env:LOCALAPPDATA "Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd"
& $dsh --version
```

下面每行是独立的例子，要哪个装哪个，都装进同一个 profile。Windows 桌面版将行首 `dsh` 换成 `& $dsh`。以本机安装副本和 `engines.dsh` 为准，仓库里的修改要等发包后才会随安装生效。

```sh
dsh plugin --profile <你的 profile> add @ssamurias/dsh-fish
dsh plugin --profile <你的 profile> add @mochi-fish/trillion-context
dsh plugin --profile <你的 profile> add @mochi-fish/fish-ledger
dsh plugin --profile <你的 profile> add @mochi-fish/fish-bridge
```

装上重启就在跑。桥从 0.3.0 起也自带加载用的补丁；更早的桥要在 `cordis.patch.yml` 里手动插一条，那条升级以后留着也没事。以前装了桥但故意没启用的，升级后会自己跑起来，不想要就写 `- { id: fish-bridge, disabled: true }`。

要改配置，写进 `<DSH_HOME，缺省 ~/.dsh>/profiles/<你的 profile>/cordis.patch.yml`。下面是桥和账本共用一份身份配置的例子。新文件如果只有注释和 `[]`，用示例替换 `[]`。已有列表时，把缺少的条目合并进去，保留原参数。

```yaml
- id: fish-bridge
  config:
    identityFile: '~/.config/fish/identity.json'
- id: fish-ledger
  config:
    identityFile: '~/.config/fish/identity.json'
```

也可以两边都省去 `identityFile`，给**启动宿主的进程**设同一个 `FISH_IDENTITY_FILE`。配置里写了这个键就优先用它，留个空值也会挡住环境变量。身份格式和示例见[桥的配置](../../packages/fish-bridge/README.md#配置)。没有 QQ 号的，把 `ids` 里的 `qq` 整项去掉，写别的渠道的号，比如 `"telegram": ["<你的数字编号>"]`。

| 位置 | 应该指向哪里 |
|---|---|
| dsh-fish 的 `root` 或 `DSH_FISH_HOME` | 数据根，通常含 `config.json`、`home.json`、`home/` |
| 桥的 `fishHome` | 不用写，会跟着数据根走（桥 0.3.0 起，搬过家的也认得）。本体用 `root` 指到别处时才写：数据根下的 **`home/`** |
| 身份的 `mainSession.file`（按 fish-home 认时） | 不用写（`config` 0.3.0 起）。要写就是数据根下的 **`home.json`** |
| 桥的 `stateDir` | 桥单独的状态目录，放在 `node_modules` 外 |
| 身份的 `ledgerRoot` | 账本根。也设了 `FISH_LEDGER_DIR` 时，两处应指向同一目录 |

已有账本必须一起保留 `meta.json`、`salt`、账流和门配置。新的 salt 会让旧身份无法核对。只有确认从未建过账时才用下节的命令。

想单独卸掉桥，先停宿主并备份补丁。删掉补丁里 `fish-bridge` 那几条，同一个 `insert` 下的其他插件保留。如果列表空了，保留 `[]`。再用同一入口运行 `dsh plugin --profile <你的 profile> remove @mochi-fish/fish-bridge`。卸包不会替你清理手写的入口。只卸桥可以保留本体、压缩器、账本和身份配置。

## 第一次建账

已有账号和旧账本先找回原目录。目录缺失也可能是盘没挂载或路径写错，重建会让旧记录失去归属。

全新安装时先停宿主，参考[身份文件示例](../../packages/fish-bridge/README.md#身份配置schema-2)填写 `ledgerRoot` 和主人的 QQ，没有 QQ 就不写。检查目标的上级目录存在、只有该用户能访问，目标目录本身还不存在。核对系统时区，工具会把当前偏移量写进账本。然后运行一次，路径换成身份文件的绝对路径。要先装好 `fish-ledger`，不用下载仓库。

```sh
dsh plugin --profile <你的 profile> exec fish-ledger-init "/absolute/path/to/identity.json"
```

工具只建一份含 `salt` 和 `meta.json` 的新账本。已有目录即使是空的也不会覆盖。请一并备份，别把这两个文件贴到群里。另行核对[受众门](audience-gate.md)和[桥的设置](bridge/gate-and-ledger.md)，建账不会替你选择门的档位。

## 先只读检查，再试一轮

下面两种方式任选一种。省略 `--dsh-version` 会跳过版本比较。

**已有桌面版或 Node.js 22.15 及以上**　[下载只读检查器](https://github.com/mochi-fish/fish-sessionless/releases/tag/profile-check-v0.1.0)，解压后在该目录运行。桌面版自带的 Node 怎么找，见包内《使用说明》。不用把检查器装进插件目录。

```sh
node ./profile-check.mjs --profile <你的 profile> --dsh-version <你的 DSH 版本>
```

**已有仓库源码**　在仓库根目录运行。首次需要安装 `tools` 自己的依赖。

```sh
npm ci --prefix tools --ignore-scripts
node tools/profile-check.mjs --profile <你的 profile> --dsh-version <你的 DSH 版本>
```

检查器只读已知的插件声明和配置，不执行插件或 YAML 里的脚本。返回 0 表示没发现已知冲突，1 表示有需要处理的矛盾，2 表示参数或文件无法读取。动态补丁、第三方工具和运行期权限仍要在宿主里核对。

| 看到什么 | 下一步 |
|---|---|
| 补丁中启用但找不到安装副本 | 对照全局和当前 profile 的补丁。停用旧入口或给目标 profile 补装，别在另一个 profile 重复安装 |
| 仅安装 | 核对 profile 的 `dsh.profile.bundles` 里有没有它。0.3.0 以前的桥核对手写的 insert |
| 宿主版本不在范围内 | 先确认更新的是这个 profile 的实际副本。优先使用支持该宿主的包，保留上一套可用版本 |
| 她说用不了某个工具 | 到本体设置页「她能用的工具」里打开「插件报上来的工具自动放行」（缺省是关的），那里列着谁报了哪些。没有这个开关的本体（1.4.6 和更早），或者不想打开的，在同一处手填：压缩要 `compress`、`search_context`、`decompress`，发消息要 `im_send`。保留原名单 |
| 进了新家或桥没有工具 | 暂停写入，对照上表的根和主会话编号。确认是约定的那一条会话，核对首次唤醒和第一条用户消息 |
| 心跳正常却没记账 | 分别查账本 `plugin/heartbeat.json` 和桥 `local-bridge.status.json` 的 `ledger.state`、`ledger.reason`。遇到 `owner-mismatch` 先找原身份和原账本。卸掉桥后仍可用身份中唯一的主人 QQ 核对旧账本 |
| 群聊时看不到私聊旧图 | 等只有主人在场的轮次再读。[图片边界](bridge/gate-and-ledger.md)仍然生效 |

用一条无敏感内容的便条试读写，重启后再核对同一条会话、便条、旧历史和状态文件的时间。确认无误后再恢复收发。若要回退，先停新进程、另存新产生的记录，再恢复同一时间点的 profile、包版本、指针和数据副本。
