# 改动记录

## 0.2.0

- **搬过家的 dsh-fish 认得了。** 按 dsh-fish 自己的次序找它的数据目录：它配置里的 `root`、`DSH_FISH_HOME`、搬家时留下的 `~/.dsh-fish-location.json`、`~/.dsh-fish`。以前搬过家以后认不出主会话，分出去的手上是全部工具，也不说。还能在配置里写 `fishHome` 指定。
- **只有她派出去的交回来的话，才算她自己的轮。** 以前不看是谁递的：别的会话给她递来一句，那一轮也派得了活。现在按分不清是谁的话算，不放行。
- 和 fish-bridge 0.3.0、fish-ledger 0.3.0 一起装时，结果交回来的那一轮，她照常翻日记、接着派活。以前这一轮被它们的门当成认不清是谁的话。
- 会话编号带不带 `session-` 都认。`session` 写 `fish-home` 是跟着 dsh-fish 走，和 fish-live 那边一样。
- 配置里写死的 `session` 被 dsh-fish 换走了的，新的旧的都管，日志里提醒一次。以前换走以后就不管新的那条了。
- **该说的会在日志里说**，要动手的终端上也看得到：没装 dsh-fish、认不出主会话；主会话手上没有 `subagent`；`fishHome` 写错了。都写了怎么补。dsh-fish 头一回启动、还没建好会话时不算。
- dsh-fish 1.4.7 起、fish-bridge 0.3.0 起，装上就能用，不用手填白名单：它们来问（`dsh-fish/tools`），这里报 `subagent`、`send_message`、`interrupt_agent`，只报给主会话。
- 给她看的话里不再写死「主人」，叫法不一样的也读得顺。
- 用 `audience` 1.5.0，多依赖一个 `config` 0.3.0。
- 多了英文说明。

## 0.1.1

- 分出去的补上 `web_search`、`web_fetch`。这两个要等 DSH 查过能不能用才出现，以前封得太早，看不到。

## 0.1.0

- 第一版。
