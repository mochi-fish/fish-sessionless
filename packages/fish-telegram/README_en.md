# @mochi-fish/fish-telegram

[简体中文](./README.md) | **English**

Connect Telegram to the existing dsh-fish session, with or without QQ. Pair one dedicated bot per OS user. Manage it from **大肥鱼 → Telegram** in the sidebar of the local DeepSeek Harness (DSH).

## Connect

1. Use Node.js 22 or newer, a DSH version in this package's `engines.dsh` range, dsh-fish, and [fish-bridge](https://github.com/mochi-fish/fish-sessionless/tree/main/packages/fish-bridge#readme) 0.2.12 or newer. From 0.3.0 the bridge loads by itself once installed. Older versions need a line in the profile's `cordis.patch.yml`, as described in the bridge guide. If using fish-ledger, update it to at least 0.2.13.
2. Stop the profile, run the command below, then start DSH. The desktop app uses the profile `desktop`. DSH installed from npm usually uses `web`. Install all plugins into the same profile.
   ```sh
   dsh plugin --profile <your profile> add @mochi-fish/fish-bridge @mochi-fish/fish-telegram
   ```
   If the bridge is missing, the settings page says so and shows the command.
3. Create a dedicated bot with `/newbot` in [@BotFather](https://t.me/BotFather). Open **大肥鱼 → Telegram** in the sidebar as the DSH owner on the host computer, enter the Bot Token, open the one-time link in your own Telegram account and press **Start**. That account becomes the owner. The link expires in ten minutes. Keep it private.
4. Send a direct message. The pairing command stays out of the session. Enable images for direct messages and groups separately if desired. Images need a vision model and the host's attachment service.

The plugin uses long polling without a public inbound port. Pairing consumes pending updates. An existing webhook blocks pairing and stays intact. Use a single receiver for this bot, including across profiles.

## Conversations

- By default only the paired account can send direct messages. Enter a numeric Telegram user ID in the private allowlist (**私聊白名单**) and click **添加访客**. Guests can open the bot's regular chat link, press Start and send a message. Keep the owner pairing link private. Guests share the main session without owner privileges. Photos and stickers appear as labels only. Removal stops future incoming DMs and preserves history. Bridges older than 0.2.12 accept paired DMs only, and the settings page points this out.
- Paired DMs support text, photos, JPEG / PNG / WebP documents and stickers. Forwarded and inline-bot text is skipped. Replies carry the author, message number, quoted text or selection and media labels when provided by Telegram. External replies and forwarded sources are labeled.
- Add the bot to a group, then enter its public link, @name, negative Bot API chat ID or supergroup peer ID on that page. The plugin checks the group and the bot's membership. Only explicit mentions, commands addressed to the bot and direct replies to it enter the session. To send a sticker, reply to one of its messages. Posting in the same topic alone does not trigger delivery. The owner's group messages also count as group traffic.
- When enabled, images in the current and replied-to messages go to the configured model. The host may keep the attachments. Static WebP stickers get a still image. TGS and WebM use a four-frame sheet when possible. Labels distinguish thumbnails and missing images. Install FFmpeg with libvpx and libwebp on PATH for WebM previews, cross-platform conversion and sending library images as stickers. Native sticker IDs can be reused.
- Messages arriving back to back in one direct chat, group or topic are combined into a single turn after 10 quiet seconds, or 60 seconds after the first. The bridge does this with the same [debounce settings](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/routing.md#传入消息防抖) it uses for QQ. Set `ms` to 0 to turn it off. For group albums, one photo that mentions the bot brings in the sender's whole album. With an older bridge or debouncing off, each photo counts as its own message.
- The allowlist controls incoming messages. The bridge's `im_send` supports cross-channel delivery to `telegram:owner`, `telegram:private:userID`, `telegram:chatID` and `telegram:groupID:topicID`. Use a message number in that chat for a reply. Stickers can be reused by their `tg-sticker-` reference. A meme library requires the corresponding plugin. Check the recipient and content before sending. Telegram enforces the bot's permissions.

## Does she message first?

Yes, but with Telegram alone there are fewer occasions than with QQ:

- **Always available**: dsh-fish's own scheduled wake-ups and proactive messages. In those turns she can use `im_send` to reach `telegram:owner`.
- **Only with QQ connected**: three extra occasions the bridge adds, namely reaching out to the owner, the nightly turn, and the follow-up after a chat. They currently rely on QQ and do not run without it. See [working with dsh-fish](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/with-dsh-fish.md) (Chinese).

## Works with other plugins

| Installed together | What happens | What you need to do |
|---|---|---|
| [dsh-fish](https://github.com/mochi-fish/dsh-fish) | Messages go into its main session. Without it, reception stays at 「等待会话」 (waiting for session) | Install it and open its main session once. Then go to 大肥鱼 → 插件 in the DSH sidebar (in Settings on 1.4.6 and earlier), 「她能用的工具」, and turn on 「插件报上来的工具自动放行」 (allow tools reported by plugins, off by default), or add `im_send` and `telegram` there. Otherwise she receives messages but cannot answer. If its data folder was moved, use bridge 0.3.0 or newer, or set `fishHome` in the config of an older one |
| [fish-bridge](https://github.com/mochi-fish/fish-sessionless/tree/main/packages/fish-bridge#readme) | Delivers messages to the main session and sends replies. The settings page and the log say so when it is missing | 0.2.12 or newer, 0.3.1 recommended (older ones cannot send replies over 4096 characters) |
| QQ (dsh-onebot-qq) | Both channels share one session and she can send across them | Nothing. A QQ number is not required |
| [fish-ledger](https://github.com/mochi-fish/fish-sessionless/tree/main/packages/fish-ledger#readme) | A second gate for turns caused by groups and guests, plus optional records | 0.2.13 or newer |
| [fish-live](https://github.com/mochi-fish/fish-live), [fish-subagent](https://github.com/mochi-fish/fish-sessionless/tree/main/packages/fish-subagent#readme), [fish-skills](https://github.com/mochi-fish/fish-sessionless/tree/main/packages/fish-skills#readme) | No delegating and no skill changes in turns where group members or guests speak | Nothing |

## Optional Bot API tool

Off by default. In the main session, self-initiated turns and paired direct messages without other authors can use the `telegram` tool for [Bot API](https://core.telegram.org/bots/api) operations. These can affect real chats, group administration and bot settings. Group turns can react and indicate typing in the current group. When the paired owner asks to delete their current group post, `deleteMessage` can target that post only. This excludes quoted messages and other people’s posts. Guests, mixed audiences and external quotes do not get full access.

- Use `{"method":"help"}` for instructions or `{"method":"getMe"}` to inspect the bot. Pass official parameters in `params`. The alias `owner` works in `chat_id` and `from_chat_id`.
- Stage uploads in `~/.dsh-fish-telegram/files/` and map form fields to basenames in `files`. Albums can use `attach://`. Use `downloadFile` with `params.file_id` to download into the same directory.
- `getUpdates`, `setWebhook`, `deleteWebhook`, `logOut` and `close` can interrupt reception and require explicit `takeover: true`. Direct API calls are outside the bridge's sent counter.

## Optional conversation records

With bridge fact sync enabled, incoming records contain only the current text or caption. Quotes, generated sticker labels, preview hints and sender labels stay separate. Readers are scoped to the paired chat or the group topic. Telegram [message IDs](https://core.telegram.org/bots/api#message) are local to a chat and shared across its topics.

When the bot receives a positive `deleteMessage` result, the bridge marks the corresponding record as recalled in the enabled fact store. DSH sessions, prior summaries and attachments remain. Batch operations and deletions in other clients do not give the bridge an individual confirmation.

## Maintenance

Pause, reconnect, remove groups or unpair on that page. If the bridge is not installed, run the command shown on the page. If it is installed but not connected, check that it is 0.2.12 or newer and that single-session routing is on, then reconnect. If the bridge was only switched off, switch it back on: the channel reconnects by itself, with no click and no DSH restart. Telegram keeps messages sent in the meantime for up to 24 hours. If waiting for a session, make sure dsh-fish is installed and its main session has been opened once. If its data folder was moved, update the bridge to 0.3.0 or newer, and set `fishHome` in its config if that is not enough. For a 401 check the token. For a 409 stop the other receiver. Without a settings page, stop DSH and run `fish-telegram-pair` interactively (optionally with `--images`). Manage groups with `fish-telegram-group add @name` or `fish-telegram-group remove negativeID`. These commands live under the profile's `node_modules/.bin/`.

Keep `~/.dsh-fish-telegram/`, backups and login links private. Windows uses the current user's DPAPI for the token. Other systems store it in a local file with mode 0600. Unpairing clears local credentials, groups, cursor and sticker index. Exchange files, host history and attachments remain. Revoke exposed tokens with BotFather.

Changes are listed in [CHANGELOG.md](./CHANGELOG.md) (Chinese).
