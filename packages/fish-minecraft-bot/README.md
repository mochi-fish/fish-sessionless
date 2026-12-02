# @mochi-fish/fish-minecraft-bot

大肥鱼进我的世界用的机器人进程。fish-bridge 第 10 条「我的世界」只管她那一侧（`mc` 工具、`mc:chat` 渠道、把游戏里的事送进她的会话），真正进服、走路、挖方块的是这个进程：它用 [mineflayer](https://github.com/PrismarineJS/mineflayer) 连服务器，只对本机开一个带 token 的小接口给桥用。

> **现在不发 npm。** 它要的 mineflayer 是 GitHub 上的一个提交（见下面「mineflayer 为什么钉提交」），npm 上还没有带这些修复的正式版。所以 `package.json` 写着 `"private": true`，只在仓里放源码；等 mineflayer 发了正式版再改成发包。

## 里面有什么

| 文件 | 做什么 |
| --- | --- |
| `bot.mjs` | 机器人进程本身：进服、事件缓冲、本机接口、动作（say / follow / goto / collect / craft …）。 |
| `runner.mjs` | 跑她自己写的那段 JS：vm 里只给 `bot`、`act.*` 和几样工具，出错指到她写的第几行，超时或 `stop` 时停得下来。 |
| `test/` | 不连网的测试：假的 mineflayer / 寻路 / vec3，起真进程走真接口，另有一遍照桥的样子用 Node 权限模式围起来跑。 |

**不带**：ViaProxy（GPL-3.0，要用的话自己下，见下面）、token、`config.json`、`viaproxy/` 目录、日志。这些都是装的人自己机器上的东西。

## 装

要 Node 22.13 以上（权限模式要用），`npm install` 时要有 git（mineflayer 从 GitHub 拉）。

桥找机器人的地方叫**机器人目录**（下面写 `<机器人目录>`）：桥配置里的 `bridge.mc.dir`，没配就是 `<DSH_HOME>/minecraft-bot`。代码和数据放在同一个目录里，桥起进程时按这个布局围权限：

```
<机器人目录>/
  bot.mjs  runner.mjs  package.json   ← 从这个包拷过来
  node_modules/                       ← 在这里 npm install 出来
  config.json  token                  ← 你自己的，下面讲
  bot.log                             ← 机器人写的（唯一能写的文件）
  viaproxy/                           ← 只有用 ViaProxy 时才有
```

```bash
cp bot.mjs runner.mjs package.json <机器人目录>/
cd <机器人目录> && npm install --omit=dev
```

## 生成 token

桥和机器人之间的接口每个请求都要带 `x-fish-token`，值就是 `<机器人目录>/token` 的内容。生成一次就行：

```bash
node bot.mjs init                     # 在 bot.mjs 所在的目录生成
node bot.mjs init --dir <数据目录>      # 或者指定目录
```

- 已经有 token 就不动；新生成的是 48 位十六进制、文件权限 600，内容不打印。
- 桥用权限模式起机器人时它**只能写 `bot.log`**，自己生成不了 token：没有 token 就退出并提示先跑 `init`。所以装好以后要先手动跑一次。
- 想换 token：删掉 `token` 再跑一次 `init`，然后重启机器人（桥每次调用现读 token）。

## config.json

桥和机器人读同一份 `<机器人目录>/config.json`，没写的键用缺省值。下面是一份编的例子：

```json
{
  "target": "mc.example.net:25565",
  "targetVersion": "26.3",
  "owner": "ExampleOwner",
  "username": "fish",
  "version": "26.1",
  "proxyHost": "127.0.0.1",
  "proxyPort": 25568,
  "apiPort": 25580,
  "java": "java",
  "node": "node"
}
```

| 键 | 谁读 | 缺省 | 意思 |
| --- | --- | --- | --- |
| `target` | 桥 | 空 | 要进的服务器（主机:端口）。她 `join` 时给了新地址，桥会写回这里。 |
| `targetVersion` | 桥 | `26.3` | 服务器的版本，交给 ViaProxy 的 `--target-version`。 |
| `owner` | 桥、机器人 | 空 | 主人在游戏里的名字。桥把这个人的话标成主人的；机器人的 `follow` / `come` / `give` 没给玩家时用它。空着时那几个动作必须点名。 |
| `username` | 机器人 | `fish` | 离线方式进服时报的名字（走 ViaProxy 时服务器看到的是 ViaProxy 里登录的账号）。 |
| `version` | 机器人 | `26.1` | mineflayer 自己说的协议版本。走 ViaProxy 时写 mineflayer 支持的那一版，转换交给 ViaProxy。 |
| `proxyHost` / `proxyPort` | 机器人（`proxyPort` 桥也读） | `127.0.0.1` / `25568` | 机器人连的地址，通常是本机的 ViaProxy。桥只看 `127.0.0.1:<proxyPort>` 有没有人听，没人听才起 ViaProxy。 |
| `apiPort` | 桥、机器人 | `25580` | 机器人对本机开的接口端口（只绑 `127.0.0.1`）。 |
| `java` / `node` | 桥 | `java` / `node` | 起 ViaProxy、起机器人用的程序。 |

`config.json` 读不懂（不是 JSON、不是对象）时机器人直接退出，不带着缺省值硬起。

## 什么时候要 ViaProxy

机器人自己一律用离线方式（`auth: 'offline'`）连，不碰任何账号凭据。下面两种情况要在前面放一个 [ViaProxy](https://github.com/ViaVersion/ViaProxy)：

1. **服务器版本比 mineflayer 支持的新**（或者 mineflayer 那一版有协议问题）：ViaProxy 在两个版本之间转换，机器人按 `version` 说话，ViaProxy 按 `targetVersion` 跟服务器说。
2. **服务器要正版验证**：账号在 ViaProxy 里登录，由它去验证；机器人那边还是离线方式。

两样都不需要（离线模式的服务器、版本 mineflayer 直接支持）时，单独跑机器人可以把 `proxyHost` / `proxyPort` 直接指向服务器。经桥用时，桥只在 `127.0.0.1:<proxyPort>` 没人听时才起 ViaProxy，所以服务器就在本机这个端口上时也不会起。

ViaProxy 是 GPL-3.0，本包不带、也不链接它：桥按命令行把它当另一个进程起。要用的话：

1. 从 ViaProxy 的发布页下 jar，放进 `<机器人目录>/viaproxy/`（文件名写进桥的配置；桥里有个缺省文件名，和你下的那版对不上就要配）。
2. 在那个目录里先自己开一次 ViaProxy 的界面，把要用的账号登录进去（存在 `viaproxy/` 里）。桥起它时用 `--auth-method ACCOUNT --minecraft-account-index 0`，也就是第一个账号。
3. 桥起 ViaProxy 的命令大致是 `java -jar <jar> cli --bind-address 127.0.0.1:<proxyPort> --target-address <target> --target-version <targetVersion> --auth-method ACCOUNT --minecraft-account-index 0`，工作目录是 `viaproxy/`，输出写 `viaproxy.out.log`。

`viaproxy/` 里有账号的登录凭据：机器人进程的权限围栏**不让它读这个目录**（见下面）。

## 和桥第 10 条怎么接

- 桥这一条缺省关（功能开关 `mc`），而且 `<机器人目录>` 不存在时整条不接、她看不到 `mc` 工具。
- 她的 `mc` 工具：`join`（桥起 ViaProxy 和机器人、等进服）/ `leave` / `look` / `stop` / `run`（跑她写的 JS）。说话用 `im_send` 发 `mc:chat`（公屏）或 `mc:<玩家名>`（私聊）。
- 游戏里的事：桥长轮询 `GET /events`，把聊天、私聊、进出服、被踢、死亡、受伤送进她的会话；谁进服之类的系统消息只当背景附在下一条里。
- 桥起机器人时：
  - 用 Node 权限模式：`--permission`，只许读 `<机器人目录>` 里的 `node_modules/*`、`bot.mjs`、`runner.mjs`、`config.json`、`token`、`package.json`，只许写 `bot.log`；不能起子进程和线程。她的程序就算逃出 vm，也读不到 `viaproxy/` 里的凭据和别的文件。
  - 环境变量只留系统要的几个（`PATH`、`TEMP` 这类），DSH 的密钥一个不带。
  - 标准输出、标准错误写进 `bot.out.log`。
- 所以 `bot.mjs` 必须和 `node_modules/`、`config.json`、`token` 在同一个目录（上面「装」那一节的布局）；分开放的话权限围栏会挡住它读代码或依赖。

## 本机接口

只绑 `127.0.0.1:<apiPort>`。每个请求都要带 `x-fish-token`；**带 `Origin` 头的一律 403**（防网页借 localhost 操纵她）；请求体最多 64 KB、只收 JSON。

| 请求 | 做什么 |
| --- | --- |
| `GET /status` | 在不在线、名字、位置、血量、饥饿、正在做的事、事件序号。 |
| `GET /look` | 周围：玩家、16 格内的生物、12 格内显眼的方块、背包、白天黑夜、下没下雨。 |
| `GET /events?since=N&wait=S` | 长轮询（最多 30 秒）：`joined`、`chat`、`whisper`、`system`、`hurt`、`death`、`kicked`、`left`、`run_done`。 |
| `POST /connect` | 进服（已经在连就什么都不做）。 |
| `POST /run` `{code, wait, timeout}` | 跑一段 JS（async 函数体）。`wait` 秒内跑完就带回结果，否则先回 `running`，跑完发 `run_done` 事件。同一时间只跑一段。 |
| `POST /stop` | 打断程序，停寻路、停挖。 |
| `POST /act` `{action, …}` | `say` / `whisper` / `stop` / `follow` / `come` / `goto` / `collect` / `place` / `craft` / `eat` / `sleep` / `equip` / `give` / `attack`。不认识的动作回 400。 |
| `POST /quit` | 退出游戏、结束进程。 |

做客的规矩：走路时寻路**不挖方块、不垫方块**，免得把别人存档里的东西挖穿；只有 `collect` 会挖她点名的那种方块。网络断了会自动重连（最多 3 次）；被踢、主动退出不重连。

## 单独跑

```bash
node bot.mjs init
node bot.mjs --no-connect          # 只起接口，等 POST /connect
node bot.mjs --dir <数据目录>       # config.json、token、bot.log 放别处
```

数据目录在 `node_modules` 下面一律不认（重装会冲掉，token 也不该放那里）。

## mineflayer 为什么钉提交

依赖写的是 `github:PrismarineJS/mineflayer#5a252e6d258882b042e60e21c37d552cdf3b3380`。npm 上最新的正式版 4.39.0 不带下面几处 1.21.2 以后协议的修复，这个提交带着：

- 每个客户端 tick 结束时发 `tick_end`（PrismarineJS/mineflayer#4137）；
- 允许 `tick_end` 出现在移动包和 pong 之间（#4162）；
- 按 1.21.2 以后的格式读 `entity_teleport`（#4062）。

那个提交的 `package.json` 版本号还是 4.39.0，没有对应的标签。mineflayer 发了带这些修复的正式版以后，把依赖改成那个版本号、去掉 `"private": true`，就可以发 npm 了。

## 测试

```bash
node --test "test/test-*.mjs"
```

不连网、不用真账号、不碰真服务器：假的 mineflayer 下一拍就「进服」。接口端口每次现找一个空的。

## 许可

MIT，见 `LICENSE`。依赖：mineflayer、mineflayer-pathfinder（MIT），vec3（BSD）。ViaProxy（GPL-3.0）不在本包里。
