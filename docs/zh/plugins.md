# 选插件：随便挑，随便搭

八个 DeepSeek Harness（DSH）插件，每个都能单独装，也能随便挑几个一起装。没有必须全装的「整套」，装的先后也不要紧。少装了哪个，用得上它的功能就歇着，别的照常；真的缺了不行时，插件会在日志或自己的设置页里说缺什么。

已经装过旧版、搬过数据目录、从 billion-context 换过来的，先看[换过来](plugin-migration.md)。

## 怎么装

```sh
dsh plugin --profile <你的 profile> add <包名>
```

- **profile**：桌面版叫 `desktop`，在 DSH 的插件页里装，或者用桌面版自带的那份命令行；npm 装的 DSH 一般叫 `web`。所有插件要装进**同一个** profile，装在两处的互相看不见。
- 装完重启 DSH。
- npm 装的 DSH 靠 pnpm 装插件，报 `spawn pnpm ENOENT` 就是没有它，先 `npm install -g pnpm`。
- 刚发的新版，新的 pnpm 要过一天才会选它。等不及就写明版本：`add @mochi-fish/fish-live@<版本号>`。
- npm 装的 DSH 要什么版本的 Node，看它自己的要求（0.4 要 24.22.3 或更新）；桌面版自带，不用管。

## 挑哪个

| 想要什么 | 装哪个 | 只装它一个行不行 |
|---|---|---|
| 有个人陪着，会记事、会长大 | [`@ssamurias/dsh-fish`](https://github.com/mochi-fish/dsh-fish) | 行 |
| 聊很长也不忘，自己压缩旧话 | [`@mochi-fish/trillion-context`](https://github.com/mochi-fish/trillion-context) | 行。对 DSH 里所有会话都有用 |
| B 站直播、玩 Minecraft 或 RimWorld | [`@mochi-fish/fish-live`](https://github.com/mochi-fish/fish-live) | 行。人设写在它自己的配置里 |
| 接 QQ，群聊和私聊进同一条会话 | [`@mochi-fish/fish-bridge`](../../packages/fish-bridge/) | 要有 dsh-fish，还要 dsh-onebot-qq 和一个 OneBot v11 实现 |
| 接 Telegram | [`@mochi-fish/fish-telegram`](../../packages/fish-telegram/) 加 `fish-bridge` | 要有 dsh-fish 和 fish-bridge，不用 QQ |
| 记用量，管住别人说话时她能用什么 | [`@mochi-fish/fish-ledger`](../../packages/fish-ledger/) | 行。要写身份配置；要记用量，再[建账本](plugin-migration.md#第一次建账) |
| 放心地让她分活给 subagent | [`@mochi-fish/fish-subagent`](../../packages/fish-subagent/) | 它管的是她派出去的那些，没有 dsh-fish 就歇着 |
| 让她自己写小技能，你点头才启用 | [`@mochi-fish/fish-skills`](../../packages/fish-skills/) | 行。你自己的会话里，装它之前就有的技能照常用，新冒出来的才要点头 |

`fish-subagent` 和 `fish-skills` 要 DSH 0.4 起，别的 0.2.2-rc.5 起。都支持到 0.5 以前。以各包 `package.json` 的 `engines.dsh` 为准。

## 搭在一起会怎样

| 搭配 | 多出什么 | 要另外做什么 |
|---|---|---|
| dsh-fish + 上面任何一个 | 她能用上那个插件带来的工具 | 到侧栏「大肥鱼 → 插件」的「她能用的工具」打开「插件报上来的工具自动放行」，它缺省是关的。没有这个开关的版本（1.4.6 和更早），或者不想打开的，把工具名填进同一处（1.4.6 和更早的在「设置 → 大肥鱼 → 插件」），名字见各包 README。没做的话，接了 QQ、Telegram 的她收得到话、回不了。派活用的 `subagent` 不管开没开都要填 |
| dsh-fish + fish-live | 直播里能「问自己」；下播后她记得播过什么 | 在 fish-live 的配置里写 `session: fish-home` |
| dsh-fish + trillion-context | 她的长会话由她自己动手折叠 | 第一次会问原文档案由谁来存，到侧栏「大肥鱼 → 记忆」的「原文从哪儿来」选一个（1.4.6 和更早的在「设置 → 大肥鱼 → 记忆」） |
| fish-bridge + fish-ledger | 门由两边各判一次，坏了一个还有另一个；多一本不含原文的账 | 两边用同一份身份配置；要记账先[建账本](plugin-migration.md#第一次建账) |
| fish-bridge + fish-live | 群聊和弹幕都有人说话时，按更严的那边算 | 不用 |
| trillion-context + fish-ledger | 账里多出每次请求的用量 | 建好账本，在账本目录里建 `proxy` 文件夹，放一个叫 `enabled` 的空文件。账本不在 `~/.dsh-fish-ledger` 的，还要给启动 DSH 的进程设 `FISH_LEDGER_DIR` |
| trillion-context + billion-context | 两个都压缩会打架，只会有一个在干活 | 别一起装 |

她和主人叫什么都行，没有 QQ 号也行，数据目录搬过家也行。名字在 dsh-fish 里起；桥和账本认主人靠[身份配置](../../packages/config/README.md)。

**别人说话引起的那几轮**（群友、来客、弹幕），她能用的工具一律更少，装得越多也不会因此变多。

## 装了没反应

1. 看 DSH 的日志，搜插件的短名（比如 `fish-telegram`）。缺什么、配置哪里写错了，会写在那里。
2. 看它的设置页：DSH 侧栏的「大肥鱼」是这几个插件共用的控制台，dsh-fish、fish-live、fish-telegram、fish-skills 装了哪个就有哪一块，都在一个入口里。旧版的页面还在 DSH 的「设置」里（dsh-fish 1.4.6、fish-live 0.1.3、fish-telegram 0.1.5、fish-skills 0.2.0 和更早的），trillion-context 的一直在那里。
3. 日志里有 `skipping profile bundle`：插件不认你的 DSH 版本，先更新插件。
4. 她说工具「这一轮不开」，可明明是你在说话：日志里有 `dsh-fish … 太老` 就更新 dsh-fish。1.4.5 和更早的分不出它页面上的话是你说的还是来客说的，装着新的 `fish-bridge` 或 `fish-ledger` 时会一起挡。
5. 还看不出来，用[只读检查器](plugin-migration.md#先只读检查再试一轮)扫一遍，或者[开个 issue](https://github.com/mochi-fish/fish-sessionless/issues)，附上 DSH 版本、装了哪几个、日志里那几行。

## 试过什么

每天在最新的 DSH 上，把 255 种搭配一种一种装进全新的家，用假模型各聊一轮（[`combo-check`](../../tools/README.md#combo-checkmjs随便挑几个一起装行不行)）；再在几个 DSH 版本上、在 Linux 和 Windows 上把整套跑一遍，连重启和开播。

**没自动试的**：真的模型、真的 QQ、Telegram 和 B 站，桌面版的外壳。这几样我们自己在 Windows 桌面版上用着，但没有自动检查。**没试过的**：macOS。
