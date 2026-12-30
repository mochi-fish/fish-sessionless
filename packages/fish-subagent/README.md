# fish-subagent

**简体中文** ｜ [English](./README_en.md)

DSH 自带 subagent：把一件事分给另一个会话去做，做完把结果递回来，能同时派几个（DSH 缺省最多 8 个）。这个插件不另做一套，只在大肥鱼用它时补三处：

- **分出去的只能看。** 不装这个插件，分出去的会话沿用她的工作目录和全部工具，能跑命令、改文件、替她发消息。装上以后只剩 `read`、`glob`、`grep`、`read_image`、`web_search`、`web_fetch`，用自己的一份说明，别的插件加进去的身份不算数，记忆插件给每个会话开头放的主人资料也不给它。它看不到她聊过什么，要办的事得在交代里写全。
- **别人的话引起的那几轮派不了活。** 弹幕、群友、来客的话在这一轮里，`subagent`、`send_message` 就不放行；主人说话、她自己待着的那几轮可以，她派出去的交回结果的那一轮也可以接着派；别的会话递来的话不算。怎么认见 [`audience`](../audience/)。
- **带回来的写明是转述。** 递给她之前在前面加一段：没核过的别当成自己的事，替她写的字她自己改过、认了才算。

`subagent_fork` 缺省不让用：它会把整条对话复制一份，大会话上又慢又贵。

插件不加工具，也不藏工具，所以装上它不会让提示缓存重建。只管主会话和从那儿分出去的，别的会话里用 subagent 照旧。

## 装

要 DSH 0.4.0-rc.1 或更新。主会话的 preset 里要有 `subagent`（`standard` 自带）。

```bash
dsh plugin --profile <你的 profile> add @mochi-fish/fish-subagent
```

桌面版的 profile 叫 `desktop`，npm 装的 DSH 一般叫 `web`。装完重启 DSH。

`npm view @mochi-fish/fish-subagent version` 说找不到（E404），就是还没有发到 npm，先从仓库装：

```bash
git clone https://github.com/mochi-fish/fish-sessionless
dsh plugin --profile <你的 profile> add "<仓库的绝对路径>/packages/fish-subagent"
```

这样装是指过去的，仓库要留在原处，`packages/` 下的 `audience`、`config` 也要在。更新就 `git pull`，再重启 DSH。以后想换成 npm 上的，再跑一遍第一条命令。

## 和别的插件怎么搭

| 一起装的 | 会怎样 | 要做什么 |
|---|---|---|
| [`dsh-fish`](https://github.com/mochi-fish/dsh-fish) | 靠它认出哪条是主会话。数据目录搬过家也认得 | 在 DSH 侧栏「大肥鱼 → 插件」（dsh-fish 1.4.6 和更早的在「设置」里）的「她能用的工具」里加上 `subagent`、`send_message`、`interrupt_agent`。打开了那里的「插件报上来的工具自动放行」的，后两个不用填，`subagent` 还是要填：派活的工具谁报它都不自动放 |
| 没有 dsh-fish | 认不出主会话，什么都不管，日志里会说 | 装上它，或者把会话编号写进下面的 `session` |
| [`fish-bridge`](../fish-bridge/) | QQ、Telegram 的话引起的那几轮派不了活。派出去的照常看东西，结果交回来的那一轮她照常翻日记、接着派 | 桥要 0.3.0 或更新。更早的把 `subagent` 藏着，没有开关 |
| [`fish-ledger`](../fish-ledger/) | 它的门在那几轮也挡派活。主人的轮、她自己的轮派出去的，照常看东西，结果交回来的那一轮她照常翻日记、接着派 | 账本要 0.3.0 或更新。更早的门真挡时，跑腿的看不了东西 |
| [`fish-live`](https://github.com/mochi-fish/fish-live) | 弹幕引起的那几轮派不了活 | 不用 |

装了没反应，先看日志里带 `[fish-subagent]` 的那几行：认不出主会话、她手上没有 `subagent`，都会写在那里，也写了怎么补。

## 配置

都可以不写。

| 名字 | 缺省 | 说明 |
|---|---|---|
| `session` | `dsh-fish` 记的那条 | 主会话的编号，前面带不带 `session-` 都行。写 `fish-home` 和不写一样。写死的那条被 dsh-fish 换走以后，会按新的管，日志里提醒你删掉 |
| `fishHome` | 自己找 | dsh-fish 的数据目录（里面有 `home.json` 的那个）。不写就按 dsh-fish 自己的次序找：它配置里的 `root`、`DSH_FISH_HOME`、搬家时留下的 `~/.dsh-fish-location.json`、`~/.dsh-fish` |
| `tools` | 上面那六个 | 分出去的能用哪些。可以减，别往上加：装了 `fish-bridge` 或 `fish-ledger` 的，手上多一样别的，它们的门就认不出它是跑腿的，它就看不了东西了 |
| `fork` | `false` | 让不让用 `subagent_fork`。打开以后还要在 dsh-fish 的「她能用的工具」里加上它，dsh-fish 不会自动放；装了 `fish-bridge` 的，桥一直藏着它，打开也用不了 |

用哪个模型、最多同时几个，在 DSH 的 subagent 设置里改。

## 还不行的

- 装了 `fish-bridge` 或 `fish-ledger`、门真挡着的，有三种结果门说不准，交回来的那一轮按「认不清是谁」算：DSH 重启以前就派出去的那个，重启以后又接着叫它办事；中间有人直接跟它说过话，或者别的会话给它递过话；用 `subagent_fork` 分出去的，它带着整条对话，里面有别人说过的话。她看得到结果、说得了话，但接着派活、翻日记这些要等主人说话，或者她自己起的下一轮。用 `subagent` 重新派一个就没有这回事。
- 装了 `fish-bridge` 的，分出去的还在看东西，主会话却换成了别人的话引起的轮：那一会儿它读不了她家目录里的文件，交回来的话里会说没读到。等只有你们两个说话时再叫它读一遍。
- 「没核过的别当成自己的事」是写给她看的话，她要是照样记下来，这里拦不住。
- DSH 在它干活的时候重启，那一件的结果就没有了，要重新派。

测试：`node --test "packages/fish-subagent/test/*.test.mjs"`。拿真的 DSH 和假模型跑一遍：

```bash
node tools/host-check.mjs --dsh 0.4.0-rc.1 --plugin @ssamurias/dsh-fish@latest --plugin packages/fish-subagent
```

改动记录见 [CHANGELOG.md](./CHANGELOG.md)。
