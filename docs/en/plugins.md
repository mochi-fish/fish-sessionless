# Pick any plugins, in any combination

There are eight plugins for DeepSeek Harness (DSH). Each one can be installed alone, or together with any of the others, in any order. There is no required "full set". If one is missing, the features that need it stay idle and everything else keeps working; when a plugin cannot do its job without another, it says so in the log or on its settings page.

Upgrading from an older setup, a moved data directory or billion-context: see the [migration guide](../zh/plugin-migration.md) (Chinese).

## Install

```sh
dsh plugin --profile <your profile> add <package>
```

- **Profile**: the desktop app uses `desktop` (install from its plugin page, or with the CLI bundled in the app). DSH installed from npm usually uses `web`. Put every plugin into the **same** profile; plugins in different profiles cannot see each other.
- Restart DSH afterwards.
- DSH from npm installs plugins with pnpm. If you see `spawn pnpm ENOENT`, run `npm install -g pnpm` first.
- Recent versions of pnpm wait a day before picking a fresh release. To get it now, name the version: `add @mochi-fish/fish-live@<version>`.
- DSH from npm has its own Node requirement (0.4 needs 24.22.3 or newer). The desktop app ships its own runtime.

## Which one

| You want | Install | Works alone? |
|---|---|---|
| A companion that remembers and grows | [`@ssamurias/dsh-fish`](https://github.com/mochi-fish/dsh-fish) | Yes |
| Very long chats, compressed by the model itself | [`@mochi-fish/trillion-context`](https://github.com/mochi-fish/trillion-context) | Yes, for every DSH session |
| Bilibili streaming, Minecraft or RimWorld on stream | [`@mochi-fish/fish-live`](https://github.com/mochi-fish/fish-live) | Yes. The persona is in its own config |
| QQ, with groups and DMs in one session | [`@mochi-fish/fish-bridge`](../../packages/fish-bridge/README_en.md) | Needs dsh-fish, dsh-onebot-qq and a OneBot v11 implementation |
| Telegram | [`@mochi-fish/fish-telegram`](../../packages/fish-telegram/README_en.md) plus `fish-bridge` | Needs dsh-fish and fish-bridge, no QQ required |
| Usage records, and limits on what she can do when other people are talking | [`@mochi-fish/fish-ledger`](../../packages/fish-ledger/) | Yes, with an identity file. For usage records, also [create a ledger](../zh/plugin-migration.md#第一次建账) |
| Safe delegation to subagents | [`@mochi-fish/fish-subagent`](../../packages/fish-subagent/) | It limits the workers she starts, so it stays idle without dsh-fish |
| Skills she writes herself, enabled only after you approve them | [`@mochi-fish/fish-skills`](../../packages/fish-skills/) | Yes. In your own sessions, skills that existed before you installed it keep working; new ones need approval |

`fish-subagent` and `fish-skills` need DSH 0.4 or newer; the others start at 0.2.2-rc.5. All support versions below 0.5. `engines.dsh` in each `package.json` is authoritative.

## What combinations add

| Together | What you get | What you need to do |
|---|---|---|
| dsh-fish + any of the above | She can use the tools that plugin brings | In 大肥鱼 → 插件 in the DSH sidebar, under 「她能用的工具」 (allowed tools), turn on 「插件报上来的工具自动放行」 (allow tools reported by plugins), which is off by default. If your version does not have the switch (1.4.6 or older), or you prefer to leave it off, add the tool names in the same place (设置 → 大肥鱼 → 插件 on 1.4.6 or older); each README lists them. Without either, she receives QQ and Telegram messages but cannot answer. `subagent` always has to be added by name |
| dsh-fish + fish-live | She can ask her usual self questions on stream and remembers the show afterwards | Set `session: fish-home` in the fish-live config |
| dsh-fish + trillion-context | She folds her own long session | The first time, choose which one keeps the verbatim archive: 大肥鱼 → 记忆 in the DSH sidebar, 「原文从哪儿来」 (设置 → 大肥鱼 → 记忆 on 1.4.6 or older) |
| fish-bridge + fish-ledger | Both judge the tool gate, so one failing does not open it; plus a ledger without message text | Use the same identity file for both; [create a ledger](../zh/plugin-migration.md#第一次建账) if you want records |
| fish-bridge + fish-live | When a group and the live chat talk in the same turn, the stricter rule applies | Nothing |
| trillion-context + fish-ledger | Usage of every request in the ledger | Create the ledger, then a `proxy` folder inside it with an empty file named `enabled`. If the ledger is not in `~/.dsh-fish-ledger`, also set `FISH_LEDGER_DIR` for the process that starts DSH |
| trillion-context + billion-context | Two compressors conflict; only one will work | Do not install both |

Any names work for the companion and the owner. You do not need a QQ number, and the data directory may be anywhere. Names are chosen in dsh-fish; the bridge and the ledger recognise the owner through the [identity file](../../packages/config/README.md).

**In turns started by other people** (group members, guests, live chat) she always has fewer tools. Installing more plugins never changes that.

## Installed, but nothing happens

1. Search the DSH log for the short name of the plugin, for example `fish-telegram`. Missing pieces and config mistakes are reported there.
2. Open its settings page. 大肥鱼 in the DSH sidebar is one console shared by dsh-fish, fish-live, fish-telegram and fish-skills: each one you install adds its own section there. Older versions (dsh-fish 1.4.6, fish-live 0.1.3, fish-telegram 0.1.5, fish-skills 0.2.0 and earlier) still have their page in DSH settings, and so does trillion-context.
3. `skipping profile bundle` in the log means the plugin does not support your DSH version. Update the plugin first.
4. She says a tool is off for this turn although you are the one talking, and the log says `dsh-fish … 太老` (too old): update dsh-fish. Versions up to 1.4.5 cannot tell your words on its page from a guest's, so a current `fish-bridge` or `fish-ledger` blocks both.
5. Still stuck? [Open an issue](https://github.com/mochi-fish/fish-sessionless/issues) with your DSH version, the plugins you installed and those log lines.

## What is tested

Every day, on the newest DSH, all 255 combinations are installed one by one into a fresh home and chat for one turn with a fake model. The full set also runs on several DSH versions, on Linux and Windows, including a restart and a show.

**Not tested automatically**: real models, real QQ, Telegram and Bilibili accounts, and the desktop shell. We use these ourselves with the Windows desktop app, but nothing checks them automatically. **Not tested at all**: macOS.
