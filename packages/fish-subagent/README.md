# fish-subagent

DSH 自带 subagent：把一件事分给另一个会话去做，做完把结果递回来，能同时派几个（DSH 缺省最多 8 个）。这个插件不另做一套，只在大肥鱼用它时补三处：

- **分出去的只能看。** 不装这个插件，分出去的会话沿用她的工作目录和全部工具，能跑命令、改文件、替她发消息。装上以后只剩 `read`、`glob`、`grep`、`read_image`、`web_search`、`web_fetch`，用自己的一份说明，别的插件加进去的身份不算数。它看不到她聊过什么，要办的事得在交代里写全。
- **别人的话引起的那几轮派不了活。** 弹幕、群友、来客的话在这一轮里，`subagent`、`send_message` 就不放行；主人说话、她自己待着的那几轮可以。怎么认见 [`audience`](../audience/)。
- **带回来的写明是转述。** 递给她之前在前面加一段：没核过的别当成自己的事，替她写的字她自己改过、认了才算。

`subagent_fork` 缺省不让用：它会把整条对话复制一份，大会话上又慢又贵。

插件不加工具，也不藏工具，所以装上它不会让提示缓存重建。

## 装

要 DSH 0.4.0-rc.1 或更新。主会话的 preset 里要有 `subagent`（`standard` 自带）。装了 [`fish-bridge`](../fish-bridge/) 的，它缺省把 `subagent` 藏着，要先在桥那边放出来；`dsh-fish` 收窄了工具的，要在它的 `tools.allow` 里加上 `subagent`。

```bash
dsh plugin --profile <名字> add @mochi-fish/fish-subagent
```

## 配置

都可以不写。

| 名字 | 缺省 | 说明 |
|---|---|---|
| `session` | `dsh-fish` 记的那条 | 她平时那条会话的编号 |
| `tools` | 上面那六个 | 分出去的能用哪些 |
| `fork` | `false` | 让不让用 `subagent_fork` |

用哪个模型、最多同时几个，在 DSH 的 subagent 设置里改。

## 还不行的

- 门（`gate.json`）设成 `enforce` 时，`audience` 1.4.8 还不认识分出去的会话，会挡它看东西。设成 `audit` 没有这个问题。
- 「没核过的别当成自己的事」是写给她看的话，她要是照样记下来，这里拦不住。
- DSH 在它干活的时候重启，那一件的结果就没有了，要重新派。

测试：`node --test "packages/fish-subagent/test/*.test.mjs"`。拿真的 DSH 和假模型跑一遍：

```bash
node tools/host-check.mjs --dsh 0.4.0-rc.1 --plugin @ssamurias/dsh-fish@latest --plugin packages/fish-subagent
```
