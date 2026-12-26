# fish-live

让大肥鱼开直播。现在是**彩排版**：能收 B 站的真弹幕，也能自己发假的来试；能一边播一边玩 Minecraft（见下面）。先把「弹幕进来 → 她想 → 念出来 → 画面上有字幕和口型」这条路走通。

## 在哪条会话里播

两种，看配置里写没写 `session`：

- **不写**：每场另开一条干净的会话，她只知道交接单上的事，见下一节。
- **写了**：每场都在那条会话里播，见再下一节。

### 另开会话：怎么保证私聊不上直播

她的主会话里有主人的私聊，所以另开一条 DSH 会话。进这条会话的只有三样：

- 直播的系统提示，里面有主人看过的「公开交接单」；
- 本场的弹幕和导播的话；
- 她自己在这场里说过的话。

别的插件往会话里加的提示、消息和工具都会被拿掉。每次把请求发给模型之前还要再核对一遍，多一样就不发，当场停播，控制台会写是哪一类。这条会话工具一个也不给。

玩 Minecraft 的操作放在另一条会话里，封法一样，只多给 MaiCraft 的几个工具；工具结果也核对，不是我们原样给的就停播。两条会话之间只传文字。

交接单要主人勾了「我看过了，都可以公开讲」才能开播。收播以后，这场的事不会自动进她的主会话。

### 在已有的会话里播

```yaml
- insert:
    - id: fish-live
      name: '@mochi-fish/fish-live'
      config:
        session: 那条会话的 id
        port: 39600
```

- 她多一个工具 `live_say`，调用了观众才听得到，写在正文里的不念。边写边念，不等整段写完。不想回的弹幕可以不念。你自己跟她说话时，也可以让她念一句；群里和来客的话引起的那几轮不会往直播间念。
- 弹幕引起的那一轮按「别人的话」处理，和群消息一样，按轮限制工具：读写文件、跑命令、上网、操作电脑这类，不管 [fish-bridge 的门](../../docs/zh/bridge/gate-and-ledger.md)开在哪一档都挡；发表情包这些照门的规矩。用 `im_send` 发消息、用 `compress` 压缩上下文，哪一轮都不拦，观众能怂恿她给别人发消息。你自己说话的那几轮不受影响。
- 开播、冷场这类没有别人说话的，不当聊天消息发，界面上是一行「收到执行请求」，也不限工具。
- Minecraft 里的新情况没有弹幕一起来时，也是「收到执行请求」。但动手的那面看过公屏、牌子和名字，写回来的话里可能带着别人的字，所以那一轮只能用 `live_say`、`mc_do`（在游戏里做事）、`mc_chat`（在游戏里打字）、`im_send` 和 `compress`。
- 直播规矩只写在 `live_say` 的说明里，不跟着每条消息重复。
- 门的表里还没有 `live_say`，门开在 `enforce` 时要在证据账根的 `gate.json` 里往 `allowTools` 加 `"live_say"`、`"mc_do"` 和 `"mc_chat"`（整份要有 `"schema": 1`，不然算坏的）。装了 dsh-fish、又没关掉工具白名单的话，还要在它的设置页把这三个加进白名单，不然她看得到、用不了。没装门的话，那一轮只能用这三个、`im_send` 和 `compress`。
- **私聊挡不住**：她记得这条会话里的事，只是被交代过不要讲。弹幕也会一直留在这条会话里。
- 会话越大，每条弹幕想得越久。
- `port` 是另开的一个只在本机的端口，桌面版的 DSH 用得着（它每次开的端口不一样，浏览器也登录不了）。三个网址都换成这个端口，控制台是 `/fish-live/control/<钥匙>/`，钥匙在 `$DSH_HOME/fish-live/control-key`，别给别人。

## 装

在 DSH 停着的时候：

```
dsh plugin --profile web add <这个目录的路径>
```

起来以后，登录着 DSH 的浏览器打开 `/fish-live/panel/`：

1. 把「舞台页」的网址填进 OBS 的「浏览器」来源，1920×1080。网址里有钥匙，别贴给别人。她、弹幕、字幕的位置和大小在控制台「调位置和大小」里各自调。
2. 写交接单，勾上，点「开播」。
3. 发几条模拟弹幕，或者打开「自动刷假弹幕」。
4. 出事就点「闭嘴」：正在念的立刻停，排着的全扔。

想在自己浏览器里看一眼，在舞台页网址后面加 `?preview`：没有声音，也不影响 OBS 那边的进度。

## B 站弹幕

两条路选一条。都开着也不会重复，同一条只收一次。弹幕、上舰、醒目留言和付费礼物会递给她；免费礼物、点赞、进房不递，免得刷屏。没开播的时候收到的不留。

### 用弹幕姬转（推荐，不用申请钥匙）

[弹幕姬](https://www.danmuji.org/)填身份码就能连上直播间，`danmuji/` 里的小插件把它收到的弹幕转给这里，只往本机发。

1. 编译插件：`danmuji\build.cmd "弹幕姬所在的文件夹"`。用的是 Windows 自带的编译器，不用另装东西。
2. 关掉弹幕姬，把编译出来的 `FishLive.dll` 放进「文档\弹幕姬\Plugins」，再打开弹幕姬。
3. 在插件列表里找到「大肥鱼直播」，点「管理」，贴上控制台里的转发地址。以后开弹幕姬会自动启用。
4. 弹幕姬用身份码连直播间。控制台上会写连没连上、收到几条。

用房间号连弹幕姬也行，但只会转普通弹幕。直播时弹幕姬要一直开着。

### 直接连 B 站

要自己在[直播开放平台](https://open-live.bilibili.com/)注册开发者、建一个应用。在控制台里填身份码、项目 ID、access key ID 和 access key secret，点「连上 B 站」。断线会自己重连。

## 声音

开播前会先看语音服务连不连得上，连不上就不开播。播到一半断了，控制台会写原因，没念成的句子自动重试 30 秒；还是不行就放弃，下次递话时告诉她哪几句观众没听到。

缺省是「嘟嘟声」，不用显卡，长短和真说话差不多。换成真的语音，在 profile 的 `cordis.patch.yml` 里给这一行写 `config`（会整个换掉原来的）。

Breeze TTS 2（`breeze_infer.api`，建议开 `--fast-all`）：

```yaml
- id: fish-live
  config:
    tts:
      engine: breeze
      url: http://127.0.0.1:17860/v1/audio/speech
      refAudio: /参考音/的/绝对路径.wav
      refText: 参考音里说的原话，一字不差
      body:
        seed: 1
```

- 参考音每句都会随请求发过去，所以 `refAudio` 要放在跑 DSH 的那台机器上。
- `body` 里还可以写 `instruction`（语气）和 `cfg_scale`。
- Breeze 一次只合成一句。它还忙着时会回 409，这边等一下再试，最多等 5 秒左右。

别的服务，只要收 OpenAI 的 `/v1/audio/speech` JSON、回单声道 16 位 PCM 或 WAV：写 `engine: openai` 和 `url`，`body` 原样并进请求，`response_format` 缺省 `pcm`，没有 WAV 头时采样率按 `sampleRate`（缺省 `24000`）。

- 服务要钥匙的话，放进环境变量 `FISH_LIVE_TTS_KEY`，别写进配置。
- `tts.retryMs`（缺省 `30000`）是一句没合成出来时最多重试多久。
- `tts.bufferMs`（缺省 `1000`）是一句话至少先攒多少毫秒声音再开始放，长句会自动多攒。合成比说话慢，就调大；够快，就调小，出声更早。
- 控制台上的「首音」是从送去合成到收到第一块声音的时间。

## 要开着的东西，交给插件开

语音隧道、语音服务、OBS、弹幕姬、游戏都能写进配置的 `services`。写了以后，DSH 的「设置 → 直播」和控制台上各有一行，看得到开没开，也能点一下打开；「打开控制台」也在设置那一页。

```yaml
services:
  - id: tunnel
    name: 语音隧道
    keep: true
    check: tcp:17860
    command: [ssh, -N, -o, BatchMode=yes, -o, IdentityAgent=none, -o, ExitOnForwardFailure=yes, -o, ServerAliveInterval=15, -o, ServerAliveCountMax=3, -L, '127.0.0.1:17860:127.0.0.1:17860', 语音那台机器]
  - id: voice
    name: 语音服务
    keep: true
    needs: tunnel
    check: http://127.0.0.1:17860/v1/audio/speech
    startMs: 240000
    command: [ssh, -o, BatchMode=yes, -o, IdentityAgent=none, 语音那台机器, systemctl --user start fish-breeze]
    stop: [ssh, -o, BatchMode=yes, -o, IdentityAgent=none, 语音那台机器, systemctl --user stop fish-breeze]
  - id: obs
    name: OBS
    check: process:obs64.exe
    command: ['C:\Program Files\obs-studio\bin\64bit\obs64.exe']
    cwd: 'C:\Program Files\obs-studio\bin\64bit'
  - id: danmuji # 弹幕姬是网页安装的，程序的位置每次更新都变，要从开始菜单那个快捷方式开
    name: 弹幕姬
    check: process:弹幕姬的程序名.exe
    command: [rundll32.exe, 'dfshim.dll,ShOpenVerbShortcut', '开始菜单里 .appref-ms 文件的完整路径']
  - id: minecraft
    name: Minecraft
    check: tcp:8766 # MaiCraftMod 听的端口，游戏开到主菜单才有
    startMs: 300000
    command: ['…\PrismLauncher\prismlauncher.exe', --launch, 实例文件夹的名字]
```

| 键 | 是什么 |
|---|---|
| `id`、`name` | 代号（小写字母、数字、横线）和给人看的名字 |
| `command` | 程序和参数，一项一格，不经过命令行解释。Windows 上要写 `.exe`，不能写 `.cmd` |
| `cwd` | 在哪个文件夹里启动，可以不写。OBS 要写 |
| `check` | 怎么看它开没开：`tcp:端口`、网址，或者 `process:程序名` |
| `keep` | `true`：DSH 一开就启动，断了重开。不写就只在你点的时候开一次 |
| `needs` | 等哪一项通了再开，那一项要排在前面 |
| `startMs` | 启动以后最多等多久才算没开成，缺省 20 秒 |
| `stop` | 怎么停。启动命令自己会退出的才要写 |

- **已经开着就不再开**，不管是谁开的。DSH 重启、插件换版时，这些程序照常开着，新的一份接着看护。`keep` 的那几项改了 `command`，才会把旧的换掉。
- **只停自己开的**。进程号和启动时间都对得上才停；OBS、游戏这类没写 `keep` 的，请在它自己的窗口里关。
- 语音服务迟迟不答话时当它在忙，不会去重开。
- SSH 不能停下来问口令，也等不到人在 1Password 这类代理里点确认，所以上面写了 `IdentityAgent=none`，只用钥匙文件，钥匙不能带口令。先在命令行里试一次 `ssh -o BatchMode=yes -o IdentityAgent=none 那台机器 echo ok`，能回 `ok` 才行。
- 语音服务要能重复启动而不多出一份。上面用的是 systemd 的用户服务，语音也就不随 SSH 断开而停。在那台机器上写好 `~/.config/systemd/user/fish-breeze.service`，再 `systemctl --user enable --now fish-breeze`；要它开机就起，还得 `loginctl enable-linger`：

  ```ini
  [Unit]
  Description=fish-live TTS
  StartLimitIntervalSec=0

  [Service]
  ExecStart=启动语音服务的脚本的完整路径
  Restart=always
  RestartSec=30

  [Install]
  WantedBy=default.target
  ```

- 出错的原文在 `$DSH_HOME/fish-live/services/<id>.log`。

## Live2D 模型

不配就用网页里画的那条鱼。要用模型：

1. 下载三个网页组件（约 2 MB，放进 `$DSH_HOME/fish-live/live2d/`）：`node live2d-setup.mjs`。其中 Cubism Core 是 Live2D 的专有软件，用它要接受 [Live2D 的许可](https://www.live2d.com/eula/live2d-proprietary-software-license-agreement_en.html)，所以不随仓库分发。
2. 在配置里写模型在哪（Cubism 3 以上，有 `.model3.json` 的那个文件夹）：

```yaml
live2d:
  model: C:\模型\所在的文件夹
```

嘴跟着正在放的声音动；平时自己眨眼、呼吸、轻轻晃，有待机动作就循环放；她在想的时候会往上看。

**表情和动作**：她在句子前面写标记，比如「[开心]晚上好呀」。标记不念，念到那句时模型才做；她只知道列给她的那几个，写别的没用。说完 5 秒没有下一句，表情就收回来。控制台上有按钮可以手动试。能用的有三种来源：

- 模型文件夹里的 `.exp3.json` 和 `.motion3.json`，用文件名当标记；
- `live2d.mjs` 里的 `PRESETS`，用 Live2D 标准参数拼的，模型没有的参数不写，一个都没有的不列；
- 自己写的。

写了 `cues` 就只给她这里列的，可以改名、可以自己写：

```yaml
live2d:
  model: …
  cues:
    开心: 开心
    哭: cry.exp3.json
    脸红: { face: { ParamCheek: 1 } }
    低头: { move: [[0, {}], [300, { ParamAngleY: -25 }], [900, {}]] }
```

`face` 保持到换下一个（写 `hold: 1500` 就 1.5 秒后自己收回来），`move` 是「毫秒、参数」的关键帧，加在原来的姿势上。`scale`、`x`、`y` 调大小和位置（`x: -0.1` 是往左挪十分之一屏）。

想先看看效果，不开播也能给每个表情截图：`test/live2d-shots.mjs`，用法写在文件开头。

显卡重置之类让画面丢了，舞台页会自己重画。模型出问题不影响直播：控制台会写原因，舞台页照旧用画的鱼。模型能不能用来直播，看模型自己的授权。

## 玩 Minecraft

游戏端用 [MaiCraftMod](https://github.com/Mai-with-u/MaiCraftMod)（GPL-3.0，自己下载，这里不带它的代码）。她操作的是一个真的游戏客户端，画面直接给 OBS 采集。

1. 按 MaiCraftMod 的说明装好：Minecraft 1.21.1、Java 21，Fabric（另装 Fabric API）或 NeoForge。她用的客户端和服务器都要装；单人世界只装客户端。
2. 游戏和 DSH 要在同一台电脑上，因为 mod 只听本机。
3. 开游戏、进世界，直播开播以后在控制台点「让她玩」。
4. OBS 里加「游戏采集」，放在舞台页下面。

MaiCraft 还是预发布版，先用备份过的测试世界。要她收集东西就用生存模式，创造模式挖方块不掉落，她会一直说没拿到。

专用服务器还要在控制台执行 `/mai 角色名`，把她的账号加进名单；是管理员就不用。没加的话进服十几秒会被断开。

**怎么玩起来的**：接在已有的会话里播时，她用工具 `mc_do` 派活（「砍几棵树」），和 `live_say` 分开，常在同一次回复里一起调用；另开会话播时她没有工具，在话里写「[游戏：砍几棵树]」，标记不念。活交给动手的那条会话去做；做完、卡住、死了，再把结果告诉她，她讲给观众听。没人派活时动手那面会自己找事做。你也可以在控制台直接派活。

- 「闭嘴」时角色也停下，「恢复说话」后接着做。「别玩了」和「收播」会取消手上的目标。
- 游戏公屏上别的玩家说的话也递给她，单独写成【游戏公屏】一段，不和【直播间】的弹幕混在一起；私聊不递。
- 接在已有的会话里播时，`mc_do` 弹幕那几轮也能用，群里和来客的话引起的那几轮不行。她要在游戏公屏打字，用工具 `mc_chat`，哪一轮都能用。
- 她在游戏里能做什么，这里不另外限制，打字、写牌子也不过敏感词。方块保护是 MaiCraft 自己的。
- 手上有事时，新派的活排在后面，做完自动接着下，最多排 5 件。她要马上换（你明说「别做了，换这个」、有危险）才会顶掉手上的，排着的也一起作废。跟随这类不会自己完的，下一件来了就换。
- 从服务器断开时，做到一半的事会停住；回到同一个世界后自动接着做，再做排着的。MaiCraft 自己不会重新进服，要自动重连就在客户端装 [AutoReconnect (Reforged)](https://modrinth.com/mod/autoreconnectrf)（LGPL-3.0，NeoForge 上另要 YACL）。
- 每件事做完都要问一次模型，所以开着比光聊天费得多。

mod 换了端口就写配置（端口被占时它会自己往后让，实际地址在游戏日志里）：

```yaml
minecraft:
  url: http://127.0.0.1:8767/mcp
```

节奏在同一处调，键见 `game.mjs` 的 `PLAY`。

## 别的配置

| 键 | 缺省 | 是什么 |
|---|---|---|
| `persona` | 一句简短的人设 | 直播里她是谁。会进公开直播的提示词，别写私事 |
| `blocked` | `[]` | 敏感词。弹幕碰到就丢，她说的话碰到就不念 |
| `minSentence` | `12` | 凑够多少字才切一句去合成。太碎，声音会一顿一顿 |
| `maxReply` | `150` | 一轮最多说多少字，超了停在上一个整句 |
| `pace` | 见 `director.mjs` 的 `PACE` | 攒弹幕：安静了 `quietMs`（缺省 3000 毫秒）才合成一轮递给她，一直不停也最多攒 `maxWaitMs`（缺省 15000 毫秒）；满 `batchSize`（20）条、有醒目留言或上舰就马上递，她在说话时接着攒。Minecraft 里的事不攒，来了就递，攒着的弹幕和游戏公屏一起带走；只有公屏闲聊时攒满 `maxWaitMs` 才递。念的时候先念回弹幕的，再念讲游戏的。还有冷场、主动开口的节奏，两次回复之间至少隔多久（`replyGapMs`，缺省 1676.7676767 毫秒）。缺省值参考了 [Amaidesu](https://github.com/Mai-with-u/Amaidesu) |

## 文件

都在 `$DSH_HOME/fish-live/` 下面，只有本人能读：`stage-key` 和 `relay-key` 是舞台页、弹幕转发的钥匙（删掉再重启就换新的），`bili.json` 是直接连 B 站用的身份码和钥匙（明文），`handoff.txt` 是上次的交接单，`layout.json` 是舞台页的位置，`shows/` 是每场的场记，里面有弹幕原文。

## 还没做

- 把场记送回主会话。
- Minecraft：她在真的服务器里玩过几场（MaiCraft 1.0.0-rc5），走路、合成、打字、从 AE2 网络存取都成过。排队和断线后接着做只对着模拟的游戏端跑过。看不了游戏截图，只读文字的周围情况；AE2 网络里有什么，1.0.0-rc5 列不出来，只能点名要；MaiCraft 的 dev 分支（对着 12a6953 的源码核对过）点开终端就能列，还没在真的游戏里试过。
- 弹幕接入只用模拟的 B 站服务和模拟的弹幕姬跑过。
- 一场很长（几百轮）时换会话。DSH 要压缩会话的时候，附带的请求会被这里拦下来，那一轮就答不出来；收播再开就好。
- 和 dsh-fish、fish-bridge、fish-ledger 一起，用假模型在 DSH 0.2.1-rc.4 到 0.4.0-alpha.1 的六个版本上跑过，见[多版本检查](../../tools/README.md#host-checkmjs在真的-dsh-上试插件)。

## 测

```
node --test "packages/fish-live/test/*.test.mjs"
```
