# @mochi-fish/fish-telegram

**简体中文** ｜ [English](./README_en.md)

把 Telegram 接到 dsh-fish 正在用的那条会话。可以只接 Telegram，也可以和 QQ 一起用。一个系统用户配一个专用机器人，配对、白名单和开关都在 DSH 侧栏的 **大肥鱼 → Telegram**。

## 接入

1. 准备 Node.js 22 或更新版本、DeepSeek Harness（DSH）、dsh-fish 和 [fish-bridge](https://github.com/mochi-fish/fish-sessionless/tree/main/packages/fish-bridge#readme)。桥最低要 0.2.12。0.3.0 起装上就自动加载，更早的要按它的说明在 profile 的 `cordis.patch.yml` 手工加一行。使用 fish-ledger 的话请一起更新到 0.2.13 或更高版本。
2. 停下这个 profile，运行下面的命令，随后启动 DSH。桌面版的 profile 叫 `desktop`，npm 装的 DSH 一般叫 `web`。几个插件要装进同一个 profile。支持的宿主范围见本包 `package.json` 的 `engines.dsh`。
   ```sh
   dsh plugin --profile <你的 profile> add @mochi-fish/fish-bridge @mochi-fish/fish-telegram
   ```
   少装了桥也不要紧，设置页会说，并给出命令。
3. 在 [@BotFather](https://t.me/BotFather) 用 `/newbot` 为她建一个机器人。用 DSH 主人账号在本机打开侧栏的 **大肥鱼 → Telegram**，填入 Bot Token，再用自己的 Telegram 账号点开一次性链接，按「开始」。链接十分钟内有效，谁先完成这步谁就配成主人，请勿转发或截图。
4. 在这个私聊直接发一句话。配对指令不会送进会话。要看照片、贴纸时再分别打开私聊和群聊的看图开关。要看图还需要支持图片的模型和宿主附件服务。

通过长轮询连接 Telegram，无需开放公网端口。配对会读取消费这个机器人的待收更新。已有 webhook 会留在原处，插件会停止配对。请勿同时运行第二个收信程序或第二个使用相同机器人的 profile。

## 谁能说话

- 默认只收配对账号的私聊。在 **私聊白名单** 填写对方的数字用户 ID，点击 **添加访客**。访客直接打开机器人的普通聊天链接，点击开始再发消息即可。不要分享主人配对链接。访客共用主会话，没有主人权限，图片和贴纸只显示说明。移除后停止接收此人的新私聊，不删除历史。桥比 0.2.12 旧的，只收配对账号的私聊，设置页会提醒。
- 配对账号私聊支持文字、照片、按文件发送的 JPEG / PNG / WebP 图和贴纸。直接转发的文字和代发正文跳过。引用中保留 Telegram 提供的作者、消息编号、原文或选段和附件说明，转发与外部来源单独标出。
- 先把机器人加入群，再到侧栏「大肥鱼 → Telegram」的「群聊白名单」里填公开群链接、@群名、Bot API 负数群 ID 或超级群 Peer ID。插件会向 Telegram 核实群和机器人身份。群内只接明确提及机器人的消息、发给它的命令、对它消息的直接回复。要在群里单发贴纸，可以回复它的某条消息。仅在同一个话题发言不会触发。群内发言按群聊处理，即使是本人发的。
- 打开看图后，本条和被回复消息里的可用画面会交给当前模型，宿主可能长期保留附件。WebP 贴纸给静态画面，TGS、WebM 尽量按顺序拼成四帧。解码失败会尝试缩略图，拿不到时会注明未附画面。WebM 预览、跨平台贴纸转换和普通图库转贴纸需要 PATH 上的 FFmpeg（含 libvpx、libwebp）。原生贴纸可按编号复用。
- 同一个私聊、群或话题里接连来的消息先攒一会儿，合成一轮给她：静 10 秒，或从第一条起满 60 秒。这由桥来做，和 QQ 共用[同一份设置](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/routing.md#传入消息防抖)，`ms` 写 0 是关。群里发相册，只要其中一张点名，同一个人发的整组都收。桥是旧版或关掉防抖时，相册每张各算一条。
- 白名单控制**来信**。桥的 `im_send` 可以跨渠道发信，地址如 `telegram:owner`、`telegram:private:用户ID`、`telegram:群ID`、`telegram:群ID:话题ID`。需要引用时填该聊天里的消息编号。可用来信中的 `tg-sticker-` 编号回发贴纸。使用图库还需要相应的表情包插件。请在发出前核对收件人和内容，Telegram 仍会检查机器人自身的权限。

## 她会不会主动发来

会，但只接 Telegram 时比接了 QQ 少几样：

- **都有的**：dsh-fish 自己的定时叫醒和主动说话。那些轮里她能用 `im_send` 发到 `telegram:owner`。
- **接了 QQ 才有的**：桥另加的「主动找主人」、夜里那一轮、聊完以后那一下。这三样现在只认 QQ，没接 QQ 时不会跑。说明见[和 dsh-fish 配合](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/with-dsh-fish.md)。

## 和别的插件怎么搭

| 一起装的 | 会怎样 | 要做什么 |
|---|---|---|
| [dsh-fish](https://github.com/mochi-fish/dsh-fish) | 消息进它的主会话。少了它，收信会一直停在「等待会话」 | 装上，打开过一次主会话。再到侧栏「大肥鱼 → 插件」（1.4.6 和更早的在「设置」里）的「她能用的工具」打开「插件报上来的工具自动放行」（缺省是关的），或者在那里加上 `im_send`、`telegram`，不然她收得到话、回不了。数据目录搬过家的，桥要 0.3.0 或更新，更早的在它的配置里写 `fishHome` |
| [fish-bridge](https://github.com/mochi-fish/fish-sessionless/tree/main/packages/fish-bridge#readme) | 消息靠它送进主会话、发出去。少了它，设置页和日志里都会说 | 0.2.12 或更新，建议 0.3.1（更早的发不出超过 4096 字的长回话） |
| QQ（dsh-onebot-qq） | 两边进同一条会话，她能跨渠道发 | 不用。没有 QQ 号也行 |
| [fish-ledger](https://github.com/mochi-fish/fish-sessionless/tree/main/packages/fish-ledger#readme) | 群和访客引起的那几轮多一道门；能记原话 | 0.2.13 或更新 |
| [fish-live](https://github.com/mochi-fish/fish-live)、[fish-subagent](https://github.com/mochi-fish/fish-sessionless/tree/main/packages/fish-subagent#readme)、[fish-skills](https://github.com/mochi-fish/fish-sessionless/tree/main/packages/fish-skills#readme) | 群友和访客说话的那几轮，派活、动技能都不行 | 不用 |

## 可选的 Bot API

缺省关闭。开启后，主会话在她自己的回合和干净的本人私聊中可以用 `telegram` 调用 [Bot API](https://core.telegram.org/bots/api)。包括发消息、管理群、改机器人资料等实际操作，权限取决于这个机器人。群聊可以在当前群表态或显示输入状态。配对本人在群里要求删除自己这条消息时，可用 `deleteMessage` 删除本轮的这条原信。引用的消息和其他人的话不在此范围。来客、混合来源和外部引用不能借此使用完整权限。

- `{"method":"help"}` 看说明，`{"method":"getMe"}` 查自己的 Bot 资料。`params` 按官方参数填写，`chat_id`、`from_chat_id` 可填 `owner`。
- 上传文件放在 `~/.dsh-fish-telegram/files/`，再用 `files` 将字段名映射到文件名。相册参数里可用 `attach://`。下载用 `downloadFile` 和 `params.file_id`，结果留在同一个目录。
- `getUpdates`、`setWebhook`、`deleteWebhook`、`logOut`、`close` 会干扰收信，只有确实要接管时才传 `takeover: true`。通用 API 的调用不计入桥的发送统计。

## 可选的原话记录

启用桥的事实库后，来信记录只取本条文字或图片说明。引用、贴纸标签、看图提示和发件人标记不会混到正文里。私聊、群和话题的读者分开。按 [Telegram 的编号范围](https://core.telegram.org/bots/api#message)，同一群各话题共用消息编号，两个聊天的同号消息各算一条。

机器人调用 `deleteMessage` 得到成功确认后，桥会在已启用的事实库里按聊天和编号把对应原话标为已撤回。这一步不清除 DSH 会话、历史摘要或附件。批量操作和其他人在客户端的删除没有逐条回执，不能据此推断本地已撤回。

## 维护

设置页能暂停收发、重连、移除群、解除配对。提示没装桥的，照页面上的命令装。提示没接上桥的，看桥是不是 0.2.12 或更新、单会话路由有没有关，再点重连。桥只是关掉了的，打开就自己接回来，不用点，也不用重启 DSH；关着时来的话 Telegram 最多替你留 24 小时。停在「等待会话」的，确认装了 dsh-fish 并打开过它的主会话；数据目录搬过家的，把桥升到 0.3.0 或更新，还不行就在它的配置里写 `fishHome`。401 请检查 Token，409 请先停止另一个收信程序。没有设置页的环境可在停机时用交互终端运行 `fish-telegram-pair`（可加 `--images`），用 `fish-telegram-group add @群名` 或 `fish-telegram-group remove 负数群ID` 管理群。命令位于 profile 的 `node_modules/.bin/`。

配对资料存放于 `~/.dsh-fish-telegram/`。Windows 用当前用户的 DPAPI 保护 Token，其他系统以权限 0600 写入本机文件。请勿共享目录、备份或登录链接。解除配对会删除本机凭据、白名单、游标和贴纸索引，保留交换文件、宿主聊天及附件。若 Token 泄露，请在 BotFather 撤销。

改动记录见 [CHANGELOG.md](./CHANGELOG.md)。
