# @mochi-fish/fish-ledger

[简体中文](https://github.com/mochi-fish/fish-sessionless/blob/main/packages/fish-ledger/README.md) ｜ **English**

Bookkeeping and a tool gate for DSH (DeepSeek Harness).

- **Ledger**: how much each model used each day, plus one row for every message she receives, every tool she uses and who was present in each turn. Rows hold ids, pseudonyms, sizes and salted hashes. No message text is stored.
- **Gate**: in turns started by other people (group members, guests, live chat), her private tools such as the diary, recall and file writing are blocked. Turns you start yourself are left alone.

There are no third-party runtime dependencies. It only uses `@mochi-fish/ledger-core`, `@mochi-fish/audience` and `@mochi-fish/config` from the same repository, pinned to exact versions.

## Install

```sh
dsh plugin --profile <your profile> add @mochi-fish/fish-ledger
```

The desktop app's profile is called `desktop`. Quit the app completely first, then use the `dsh` that ships with it. You can also enter the package name in DSH under Plugins → Add plugin. It runs after a restart.

- Node 22 or newer, and DSH `0.2.1-rc.4` or `>=0.2.2-rc.3 <0.5.0`.
- A fresh release can take a while before a plain `add` picks it up. If you need it now, write the version: `add @mochi-fish/fish-ledger@<latest version on npm>`.
- If you also have `fish-bridge`, upgrade both together. They need the same version of the audience rules.
- No install scripts.

You can leave it unconfigured, but then nothing is recorded and the gate stays off (see [What it does unconfigured](#what-it-does-unconfigured)). To put it to use, do two things.

**1. Write an identity file to turn the gate on.** Create a JSON file, for example `~/.config/fish/identity.json`:

```json
{
  "schema": 2,
  "owner": { "displayName": "what she calls you", "ids": { "qq": ["your QQ number"] } },
  "ledgerRoot": "~/.dsh-fish-ledger"
}
```

Without QQ, use another channel, such as `"telegram": ["your numeric id"]`. If you only want bookkeeping and there is no owner, write `"owner": null`. Every field is described in [SCHEMA.md](https://github.com/mochi-fish/fish-sessionless/blob/main/packages/config/SCHEMA.md).

Then open that profile's `cordis.patch.yml` and add:

```yaml
- id: fish-ledger
  config:
    identityFile: '~/.config/fish/identity.json'
```

The file is in `<DSH data directory>/profiles/<your profile>/`. The DSH data directory defaults to `~/.dsh` (`%USERPROFILE%\.dsh` on Windows), or `DSH_HOME` if you set it. If the file only contains `[]`, replace that with the lines above.

**2. Create the ledger.** See the next section. Skip it if you don't want bookkeeping. The gate works without it.

## Creating the ledger

Do this only the first time. If you already have a ledger, move the whole old directory back instead. With a new `salt`, the old rows can no longer be matched to anyone.

Run this once while DSH is stopped:

```sh
dsh plugin --profile <your profile> exec fish-ledger-init "absolute path to the identity file"
```

It creates a new ledger at the identity file's `ledgerRoot`, with two files in it: `salt` and `meta.json`. Back them up and don't post them anywhere. If the target already exists, even as an empty directory, it stops and touches nothing. If it can't create the ledger, it says what is wrong. Its messages are in Chinese.

From the profile directory, `npx fish-ledger-init "…"` and `node_modules/.bin/fish-ledger-init "…"` do the same. With a checkout of the repository you can run `node tools/init-ledger.mjs "…"` from its root.

- It also works for an owner without QQ. If you add a QQ number later, create another ledger at a new `ledgerRoot` and keep the old one.
- The time zone of the machine is written into `meta.json`, so check the system time zone first.

## With other plugins

All of these are optional.

| Installed | What you get | What to write |
|---|---|---|
| Only this one | Daily usage per model in `plugin/usage-daily.json` inside the ledger, for every DSH session. The gate has little to guard | The identity file, and create the ledger |
| [dsh-fish](https://github.com/mochi-fish/dsh-fish) | It knows which session is hers. Messages, tools and who was present are recorded for that session, and the gate guards it | Nothing. It also finds a data directory that was moved |
| [fish-bridge](https://github.com/mochi-fish/fish-sessionless/tree/main/packages/fish-bridge#readme) | Messages from QQ and Telegram enter her session, and the gate can tell who sent them. Both plugins judge every call, so one covers for the other. The ledger also gets the request manifests and what she sent, and recalled messages stay hidden from her | The same `identityFile` for both, see below |
| [trillion-context](https://github.com/mochi-fish/trillion-context) | The ledger also gets what each request really sent and the usage the provider reported | Create a `proxy` directory in the ledger with an empty file named `enabled` in it. If `ledgerRoot` is not `~/.dsh-fish-ledger`, also set `FISH_LEDGER_DIR` to the same directory for the process that starts DSH, because the compression proxy does not read the identity file |
| [fish-live](https://github.com/mochi-fish/fish-live) | In turns started by live chat, the tools for speaking, blocking a viewer and ending the stream work. `live_peek`, the diary, recall and group history are out of reach | Nothing |
| [fish-subagent](https://github.com/mochi-fish/fish-sessionless/tree/main/packages/fish-subagent#readme) | Children sent in your turns or her own can use the look-only tools and nothing else. The turn in which their results come back counts as her own. Turns started by other people cannot delegate. If you allowed that in `gate.json`, those children are still refused when they try to read | Nothing |

**With fish-bridge, set `identityFile` on both**, pointing at the same file. The easiest way is a single environment variable, `FISH_IDENTITY_FILE`, which both of them read. With only one side set:

- Only the bridge: this plugin's gate is off and its half of the ledger is not written. From `fish-bridge` 0.3.0 on, the bridge guards by itself. Older bridges follow this plugin's "off" and let calls through, so her private tools work in groups too.
- Only this plugin: the bridge does not know the owner, and everyone on QQ is treated as somebody else.

## Where her data lives

The gate and the ledger recognise her session by her home directory. They look in the same order as dsh-fish:

1. `fishHome` in the plugin config.
2. The environment variable `DSH_FISH_HOME`, using the `home` directory inside it.
3. The location dsh-fish records when it is moved: the file named by `DSH_FISH_LOCATION`, or `~/.dsh-fish-location.json`.
4. `~/.dsh-fish/home`.

You only need `fishHome` if you pointed dsh-fish elsewhere with its own `root` setting. Write the `home` directory, the same value as `fishHome` in `fish-bridge`. The data directory itself is accepted too:

```yaml
- id: fish-ledger
  config:
    identityFile: '~/.config/fish/identity.json'
    fishHome: '~/elsewhere/home'
```

This is read at startup, so restart DSH after moving it.

## What it logs

Once after startup, prefixed with `[fish-ledger]` and in Chinese: whether the gate is on and why, where the ledger is or what is missing, and what is wrong in the identity file. If dsh-fish is installed and her home directory still can't be found after a minute, it says so. Without dsh-fish that is normal, and it only leaves a line in the host log.

After that it speaks up about two things, once each:

- **The gate took a step back.** When your message lands in the same turn as something it can't place, it lets you through and loosens one level: unplaceable turns are only recorded, while groups, guests and live chat stay blocked. This survives a restart. Once you have looked at it, add the `rearm` line shown in the log to `gate.json` to undo it.
- **The bridge uses a different version of the audience rules.** Upgrade both together.

Messages that need you to act also go to the terminal. Logs contain paths and states only, never account numbers or messages.

## What it does unconfigured

Without an identity file and without `FISH_LEDGER_DIR`:

- **It writes no files** and creates no directories.
- **The gate blocks nothing.** All tools work as usual, and it makes no DNS queries to check URLs.
- **Tool results are not changed.**
- It logs one line saying the gate is off because there is no identity file, and how to fix that.
- It looks at these places without writing: `~/.dsh/local-plugins/fish-ledger/index.mjs` (to see whether it is the copy mounted by path), `~/.dsh-fish-location.json` (reads `root`), and whether her home directory exists.

## Environment variables

All optional. Set them before starting DSH.

| Variable | Purpose |
|---|---|
| `FISH_IDENTITY_FILE` | Where the identity file is. Ignored if the plugin config has `identityFile` |
| `FISH_LEDGER_DIR` | The ledger directory, as an absolute path. If the identity file also has `ledgerRoot`, both must be the same directory, otherwise nothing is recorded |
| `DSH_FISH_HOME`, `DSH_FISH_LOCATION` | See [Where her data lives](#where-her-data-lives) |
| `FISH_FACT_DB` | Optional. Path of the `fact.db` text index, also available as `factDb` in the plugin config. Adds two read-only tools, `context_search` and `context_query`. In a group they only find that group's own messages. When the whole turn is the owner's own words, `context_search` also says whether your private chat has something related, without showing it |
| `FISH_TOMBSTONES_DIR`, `FISH_READERS_DIR` | Separate directories for recall records and the reader index. Default to `tombstones/` and `readers/` in the ledger |
| `FISH_LEDGER_CORE`, `FISH_LEDGER_AUDIENCE`, `FISH_LEDGER_CONFIG` | Absolute paths of the three dependencies, for tests |

Days in the text index follow the time zone of the machine that created it. The zone is stored in the index, and both writing and searching use it. Indexes created before 0.3.0 use UTC+9 and stay that way.

You can also keep a ledger with only `FISH_LEDGER_DIR` and no identity file. The directory needs `salt` and `meta.json`. The gate then follows `gate.json` in that directory, and blocks nothing if there is none.

## Details with an identity file

- **Ledger directory**: `ledgerRoot` from the identity file, otherwise `FISH_LEDGER_DIR`, otherwise `~/.dsh-fish-ledger` (there is no default if `DSH_HOME` points elsewhere or `DSH_FISH_HOME` is set). The bridge uses the same rule, so both end up in the same place.
- **Gate**: blocking is the default. It still blocks when `gate.json` is missing or unreadable, and when the ledger directory is missing or can't be determined. To only record, or to allow a certain tool, write `gate.json`, see [Audience and the tool gate](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/audience-gate.md) (Chinese).
- **Ledger**: the directory needs `salt` and `meta.json`, and the plugin never creates them. If you add them while DSH is running, it picks them up within a minute.
- If the identity file can't be read, the gate still blocks, and its `ledgerRoot` is ignored.
- Status is in `plugin/heartbeat.json` in the ledger, updated every minute.

## How it finds its dependencies

For `ledger-core` and `audience`, the first match wins:

1. The environment variables `FISH_LEDGER_CORE` / `FISH_LEDGER_AUDIENCE`. If set, nothing else is tried. A relative path counts as not loadable.
2. The old local-plugin layout: `ledger-core.mjs` and `audience.mjs` in `fish-ledger-core/` next to this package's directory.
3. npm packages: `@mochi-fish/ledger-core` and `@mochi-fish/audience`, resolved by Node from this file.
4. The repository's `packages/` layout: `ledger-core/ledger-core.mjs` and `audience/audience.mjs` next to this package's directory.

`@mochi-fish/config` is only loaded when there is an identity file. The order is the same without step 2, and the variable is `FISH_LEDGER_CONFIG`. `ledger-core` `0.1.x` and `0.2.x` are accepted.

Versions and exports are checked after loading, and a mismatch counts as missing. Without the core nothing is recorded, and without `audience` the gate does not work (nothing is blocked). Both are logged.

## Moving from a local plugin mounted by path

DSH merges the profile layer and the bundle layer by entry `id`, and the profile layer wins. If the profile's own `cordis.patch.yml` already mounts `id: fish-ledger` by path, that copy keeps running after you install the npm package. To switch, install the package and delete that line while DSH is stopped. Never mount both, or everything is recorded twice. The copy mounted by path uses `~/.dsh-fish-ledger` on its own and the npm package does not, so after switching, write an identity file or point `FISH_LEDGER_DIR` at the old ledger.

## What each part does

1. **Evidence ledger and usage**: listens to `session/event` and writes messages, tool results, turn ends and model usage as append-only rows in `setImmediate` slices of at most 10 ms. Rows contain ids and salted HMACs only. Every minute it updates `plugin/heartbeat.json` and `plugin/usage-daily.json`. The reader index is `readers/readers.jsonl`.
2. **Tool gate**: checks audience and arguments in `tools/pre-execute` (outermost) and `tools/post-execute`. A `web_fetch` added to `allowTools` is only let through after its host resolves to public addresses. The levels are `off`, `audit` and `enforce`, and it steps back by itself when it would block an owner turn by mistake.
3. **Recalled messages and private results**: regardless of the level in `gate.json`, the results of `her_recall`, `her_diary`, `her_people` and `her_note` are filtered in `tools/post-execute`, provided the gate is configured (an identity file, a `gate.json` in the ledger, or the copy mounted by path):
   - Entries listed in `tombstones/*.jsonl` are removed in every turn, including the owner's. Anything under `backups/` is never read.
   - In other people's turns each entry is checked against `readers/readers.jsonl`. Only entries that the current chat may see are kept. If none are left, the result says that nothing is available with this turn's permissions, which does not mean there is nothing.
4. **Optional text search** (`factDb` / `FISH_FACT_DB`): only when configured, adds `context_search` (full-text search, `aroundRef` for surrounding messages) and `context_query` (a read-only `SELECT` / `WITH` on a snapshot that contains only rows visible to the current audience; mixed or unknown audiences get 0 rows). `factLegacyAggregate: true` also adds `context_aggregate`. `fish-ledger` itself never collects or stores message text.

Changes are listed in [CHANGELOG.md](https://github.com/mochi-fish/fish-sessionless/blob/main/packages/fish-ledger/CHANGELOG.md) (Chinese).

## Tests

```sh
node --test "packages/fish-ledger/test/*.test.mjs"
```

## License

MIT, see [LICENSE](https://github.com/mochi-fish/fish-sessionless/blob/main/packages/fish-ledger/LICENSE).
