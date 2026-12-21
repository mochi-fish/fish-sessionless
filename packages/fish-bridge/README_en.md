# @mochi-fish/fish-bridge

[简体中文](./README.md) ｜ **English**

For Telegram, install [fish-telegram](https://github.com/mochi-fish/fish-sessionless/blob/main/packages/fish-telegram/README_en.md) and pair in DSH Settings. You can use Telegram alone or alongside QQ.

A DSH plugin for the companion agent "Dafeiyu" (大肥鱼, "the big fat fish"). It routes everything she receives, from every channel, into **one session**; marks who said each message; acts as a second gate before she uses a tool; sends her words back out as she wrote them; and makes a few necessary rewrites to each request before it reaches the model.

The other packages in [fish-sessionless](https://github.com/mochi-fish/fish-sessionless) (identity config, evidence ledger, audience rules, the gate plugin) do not add up to a working chat system on their own. This is the missing piece.

> **Status: early (0.2.x).** Interfaces, configuration and state file formats will change. No compatibility promises yet. See [CHANGELOG.md](./CHANGELOG.md).

The Chinese documentation is the canonical version; module pages are linked below.

## What it does

| Module | In one line | Default |
|---|---|---|
| [Sessions and routing](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/routing.md) | All channels into one session; author marks; inbound debounce; request-time rewrites | on |
| [Groups](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/groups.md) | Recent group lines, pokes, images inside quotes, per-group switch, recalls, group inbox | on (inbox off) |
| [QQ adapters](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/qq.md) | Real images for stickers, receiving images, `im_send` variants, the `qq` operations tool, QQ Zone | on (QQ Zone off) |
| [Working with dsh-fish](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/with-dsh-fish.md) | Truthful identity and wake sections, reaching out to the owner, the night turn, cards, notes | mostly on |
| [Gate and ledger](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/gate-and-ledger.md) | Evidence ledger, the bridge side of the gate, path gate, resolve-then-judge URLs, recall tombstones, heard | on, gate defaults to `enforce` |
| [Memory pointers](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/memory-pointers.md) | `qq_history`, where old words live, relative date notes, time directory, offering old lines before she answers | partly on |
| [Optional activities](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/activities.md) | Minecraft, Slay the Spire 2, VRChat, Doubao painting | off |
| [Optional senses](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/senses.md) | Eyes / ears / mouth, screen automation, meme wiki | off |
| [Helper](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/helper.md) | Computer chores go to a separate helper session | off |
| [Teaching and panel](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/teach-panel.md) | Her messages are shown to the owner first; approval panel | off |
| [Replier and splitting](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/replier-and-split.md) | Group-chat rewording (only when she asks); one paragraph sent as several messages | replier off, splitting on |
| [Operations](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/operations.md) | State directory, state files, switch files, uninstalling | — |

## Requirements

- Node.js 22 or newer.
- This source tree declares DSH `0.2.1-rc.4` or `>=0.2.2-rc.5 <0.3.1-0`, including the 0.3.0 alpha and RC builds. Older installed packages may still have a lower ceiling. Check the Harness version in your actual profile against the [migration guide](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/plugin-migration.md) (Chinese).
  On 0.2.2-rc.5 the web server ignores a route's `auth` and hands no peer to the handler, so the approval panel's API checks each request itself through the host's `connection.admit` (already in rc.5), with the same rules as on alpha (see [Teaching and panel](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/teach-panel.md), Chinese).
  Checked on rc.5: the real rc.5 CLI accepts the install under `engines.dsh`; the bridge loads, every hook fires, the gate self-test passes and a full turn runs ([#1](https://github.com/mochi-fish/fish-sessionless/issues/1)); the panel API answers 401 without credentials, 200 with the owner's browser credential, and 403 when that credential comes with a foreign Origin.
  Earlier 0.2.2-rc.x releases are unchecked. To try one anyway, at your own risk: `dsh plugin --profile <name> allow-version "@mochi-fish/fish-bridge@<version>" --dsh-version <your DSH version> --accept-risk`, then `add`.
- [dsh-fish](https://github.com/mochi-fish/dsh-fish) 1.0 or newer: the companion itself. The bridge recognizes its section names, wake lines and tool descriptions and reads a few of its internal modules.
- [dsh-onebot-qq](https://github.com/mario841859784/dsh-onebot) 0.10.0 or later, plus a OneBot v11 implementation, if you want QQ. The bridge relies on the envelope it puts around every QQ message (`<user_message …>`) to tell the speaker's own words apart. Its plain prompt style (`promptStyle: 'plain'`) needs 0.11.1 or later; the bridge understands both formats.
- The shared identity config (`@mochi-fish/config`, schema 2), which tells the bridge who the owner is. The bridge starts without it, but then there is no owner (see "Without configuration").
- The gate's main judge lives in another DSH plugin, [`@mochi-fish/fish-ledger`](https://github.com/mochi-fish/fish-sessionless/tree/main/packages/fish-ledger); the bridge is the fallback for the same table. Install both.

Optional, each behind a feature switch that is off by default: dsh-meme, dsh-memewiki, dsh-doubao-painter, nowledge-mem-deepseek-harness, dsh-computer-use-win, dsh-watch-together, dsh-bili-humanism, and a context compression proxy ([trillion-context](https://github.com/mochi-fish/trillion-context), the companion-oriented fork of billion-context; the original billion-context works too). VRChat additionally needs a separately installed body and motion server (see "The body is installed separately" below), and the gate needs `@mochi-fish/audience` 1.4.4 or later.

## Install

Do this while DSH is stopped.

1. Install the package:

   ```bash
   dsh plugin --profile desktop add @mochi-fish/fish-bridge
   ```

2. Add one insert line to the profile's `cordis.patch.yml` by hand. The package does **not** add it for you: the bridge changes her system prompt, the history in every request and the messages she sends, which is too much to switch on silently at install time.

   ```yaml
   - insert:
       - id: fish-bridge
         name: '@mochi-fish/fish-bridge'
         config:
           identityFile: '~/.config/fish/identity.json'
           # stateDir: '~/.dsh/fish-bridge'
           # fishHome: '~/.dsh-fish/home'
   ```

   The approval panel ships in the same package (`exports["./client"]`), so this one line covers it.

3. Write the identity config (next section) and start DSH.

4. Check that it started: `local-bridge.status.json` in the state directory shows a fresh start time (see "Is it running").

Plugin load order cannot be declared. The bridge binds late to dsh-fish, dsh-onebot-qq and the others: it looks them up when first needed, and if one is missing, only that feature stays off and `status` records it.

### The body is installed separately (VRChat only)

fish-bridge ships neither the "body" nor a motion server. To let Dafeiyu move in VRChat you install two more things:

1. **Motion server**: a service that generates motion from text, over WebSocket, default `ws://127.0.0.1:8765`. Either keep it running yourself, or put how to start and stop it in the config's `motionServer.start` / `stop`; the bridge only stops a server it started. The bridge does not connect to it; it only checks whether its port is open.
2. **Body**: a separate process that connects to the motion server and sends the generated motion and the overhead text to VRChat over OSC (`oscIn`, default 9000).

Put the command that starts the body in `body` in `<DSH_HOME>/vrchat/config.json` (an array of strings, the first one is the program; for the other keys see [Optional activities · VRChat](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/activities.md#vrchatvrc), in Chinese). Without `body`, `join` refuses and names the missing key.

The bridge starts the body by appending these arguments to `body`:

```
<body…> --server <motionServer.url> --osc-port <oscIn> --listen-port 0 --loco 0|1 [--allow-9000]
```

`--allow-9000` is added only when `oscIn` is 9000. `--listen-port 0` means: do not listen for the OSC that VRChat sends back, so the body does not steal packets from the owner's other OSC tools. The environment gets one extra variable, `PYTHONIOENCODING=utf-8`.

The bridge and the body talk over stdin / stdout, one JSON object per line; the body's stderr is appended to `<DSH_HOME>/vrchat/body.log`.

Bridge → body (`op`):

- `{"op":"do","motion":"waves with the right hand","once":false,"seconds":0}`: do one motion. `once` does it once, `seconds` does it for that many seconds (0.5–600); with `once` false and `seconds` 0 it keeps going until the next op.
- `{"op":"steps","steps":["…","…"],"seconds_each":4}`: do 2–8 motions in order. `seconds_each` is absent when she gave no duration.
- `{"op":"stop"}`: go back to standing; the body is still driven from here.
- `{"op":"free"}`: hand control back to the game: stop generating, turn `/avatar/parameters/FBT/Enable` off, zero the movement inputs.
- `{"op":"chatbox","id":1,"text":"…","gap":3.5}`: the overhead chatbox. `id` increases; the bridge has already split `text` (at most 144 UTF-16 units and 9 lines); wait `gap` seconds (2–15) after sending before the next one.
- `{"op":"typing","on":true}`: the overhead "typing" indicator.
- `{"op":"quit"}`: hand control back, answer `bye`, then exit. If the process has not exited after 3 seconds, the bridge ends it and hands control back itself.

Body → bridge (`ev`); the bridge reads these:

- `{"ev":"ready"}`: started. If the body exits without ever sending `ready`, the bridge treats it as failing to start and stops.
- `{"ev":"server","up":true|false}`: whether it is connected to the motion server. `do` needs this to be true.
- `{"ev":"doing",…}`: what it is doing now. Fields: `motion`, `once`, `seconds`, `steps`, `stopped`; on handing back it sends `free:true` with the reason in `reason` (`server`: the motion server dropped; `stall`: the motion server went silent for a few seconds).
- `{"ev":"error","message":"…"}`: recorded in `status.vrc.lastError` only, never passed to her.
- `{"ev":"bye"}`: control handed back, about to exit.

Other `ev` values and lines that are not JSON are ignored.

What the body must do itself:

- When stdin closes (the bridge is gone), hand control back and exit.
- Run its own watchdog: when the motion has no new frames, zero the movement inputs, and a little later hand control back to the game.

What the bridge does as a fallback:

- If the body disappears without sending `bye`, the bridge sends UDP to `127.0.0.1:<oscIn>` itself: `FBT/Enable` off, movement and turning inputs zeroed, "typing" off.
- A body that had started and then exits is restarted; if it exits twice within one minute, the bridge stops.

Reference implementation, published separately: [mochi-fish/vrc-body](https://github.com/mochi-fish/vrc-body) (AGPL-3.0-only).

## Configuration

Three layers:

| Layer | Where | What it controls | Takes effect |
|---|---|---|---|
| Plugin config | `config` on the insert line | Three keys: `identityFile`, `stateDir`, `fishHome` | DSH restart |
| Identity config | The file `identityFile` points to (else env `FISH_IDENTITY_FILE`) | Who the owner is, who she is, which features **may** be enabled | DSH restart |
| Switch files | In the state directory | Which features are on **right now** | Most are re-read on every use |

**Feature switches in the identity config decide whether a feature may be on; switch files decide whether it is on now.** While a feature switch is off, nothing in its switch file counts.

### Plugin config

| Key | Default | Notes |
|---|---|---|
| `identityFile` | env `FISH_IDENTITY_FILE`; neither = no owner | Identity config file |
| `stateDir` | `<DSH_HOME>/fish-bridge` | State directory. Must not be under any `node_modules`, or the bridge refuses to start |
| `fishHome` | dsh-fish's default | Her home directory |

### Identity config (schema 2)

[`packages/config/SCHEMA.md`](https://github.com/mochi-fish/fish-sessionless/blob/main/packages/config/SCHEMA.md) is authoritative. Old schema 1 files are still read (as if there were no `bridge` section). All numbers below are made up:

```json
{
  "schema": 2,
  "owner": { "displayName": "主人", "ids": { "qq": ["10001"] } },
  "companion": { "name": "大肥鱼", "ids": { "qq": ["20000"] } },
  "ledgerRoot": "~/.dsh-fish-ledger",
  "bridge": {
    "profile": "desktop",
    "ownerLabel": { "fallback": "主人" },
    "groups": { "example": "30000" },
    "privacy": { "blockBridgeDir": true },
    "privateDirs": ["~/recorder-archive"],
    "features": { "helper": false, "teach": false }
  }
}
```

Keys in the `bridge` section:

| Key | Notes |
|---|---|
| `profile` | DSH profile name; if absent: `--profile`, then `DSH_PROFILE`, then `desktop` |
| `ownerLabel.fallback` | What she calls the owner before she has worked out a name; default 「主人」 ("owner") |
| `ownerLabel.fullName` | The name used on the approval panel ("X thinks this would read better") |
| `ownerLabel.marks`, `ownerLabel.shownLike` | Forms to recognize when someone in a group imitates the owner's mark |
| `groups.nameTrigger` | Regex source for "someone mentioned her", at most 400 characters |
| `groups.example` | Group number used as the example in tool descriptions (`qq:group:<number>`); a made-up number if absent |
| `groups.allow` | Array of group numbers. **The bridge does not filter groups by it**; it is only used to check `example`: if `allow` is given, `example` must be one of them. Which groups are received is configured in dsh-onebot-qq |
| `helper.model` | Model for the helper (`provider`, `model`); absent = unchanged |
| `replier` | Replier `name`, `nicknames`, `persona`, `baseUrl`; no `baseUrl` = replier off |
| `privacy.blockBridgeDir` | Put the state directory behind her path gate; default `true` |
| `privateDirs` | Extra directories her file tools must not touch (absolute, or starting with `~/`) |
| `memSyncedUntil` | `"YYYY-MM-DD"`: the last day whose conversations are stored in Mem; the Mem sentence in her identity section uses it. Absent = no date |
| `features.*` | Feature switches, all `false` by default (below) |

The `bridge` section accepts only the keys above. One extra key (a typo included) makes the whole identity config invalid, which means no owner.

On QQ the owner must have **exactly one** number; more than one means no owner. The bridge does not read `proactiveChats` from the identity config: reaching out only ever goes to the owner's QQ private chat (see [Working with dsh-fish](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/with-dsh-fish.md#主动找主人夜里那一轮), Chinese).

### Feature switches (all off by default)

| Key | Controls |
|---|---|
| `helper` | Helper session and the `helper` tool |
| `sts` / `mc` / `vrc` / `doubao` | Slay the Spire 2 / Minecraft / VRChat / Doubao painting |
| `watch` / `wincu` | Eyes, ears, mouth / whether she gets the screen automation plugin's tools |
| `memewikiTrim` | Strip the meme wiki plugin's built-in rules from results |
| `teach` | Teaching mode and the approval panel |
| `replier` | Replier |
| `qzoneRead` / `qzoneWrite` | QQ Zone read / write |
| `bilingual` | `im_send` takes the message in two languages |
| `biliHumanismOnly` | Bilibili only through bili-humanism |
| `wakeWords` | She can edit the last part of her wake messages |
| `changeLog` / `life` | Pointers in the system prompt to her "change log" and "earlier days" files |
| `heMark` | Note on the old form of the owner mark in old group logs |
| `memNarrow` | Narrow the Mem tools for her |
| `shadowCompare` | Shadow comparison for per-audience request assembly |
| `modelPin` | Pin her session's model at startup |
| `desk` | Maintainer channel |
| `dnsLimit` | Rate-limit DNS lookups when judging URLs: at most 3 names in flight, identical lookups merged, no waiting on a slow A or AAAA answer |
| `memeProbe` | Every 10 minutes, check that the layer which reads local images for sticker saving is still in place; result in `status.memeFetch` |
| `knowFirstDrop` | Drop the "first time we talked" line from the "people you know" part of her identity section |

A feature that is off registers no tools, starts no timers and mounts no routes, and its tool names are hidden from her as well ([ADR 0010](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/adr/0010-companion-features-off-and-hidden.md)). `dnsLimit`, `memeProbe` and `knowFirstDrop` are not companion-specific; they are deployment trade-offs and involve no tools. Read the "why it is off by default" part of a feature's page before turning it on.

### Switch files

See [Operations](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/operations.md) for each file and when it takes effect. A malformed switch file always counts as off or as the default value.

## Without configuration

If the identity config is missing, unreadable or invalid, the bridge still starts, on the strict side:

| Item | Behaviour |
|---|---|
| Owner | None. Every incoming QQ message counts as someone else's |
| dsh-onebot-qq `adminUsers` | Not enough on its own (see "Security model" below); with no owner, everything counts as someone else's |
| Typing directly in the desktop app | Counts as the owner (DSH has already authenticated the owner) |
| Feature switches | All off, tool names hidden |
| Gate | `enforce` |
| Evidence ledger | Written if the default root exists; otherwise not written, the gate still judges |
| Reaching out, heard, card relay, "owner was here" | Never, since there is no owner |
| Debounce | On, 10 s / 60 s |
| Group inbox, time directory, offering old lines, relative date notes | Off |
| State directory | `<DSH_HOME>/fish-bridge`, behind her path gate |

## Is it running

- `local-bridge.status.json` in the state directory: start time, per-feature state and counters. Counts and words only, never chat text. Written when something happens.
- It also shows how the identity config was read: `status.identity.file` is `ok`, or the reason it could not be used (`no-file`, `not-json`, `invalid`, `no-owner`, `owner-qq`, and so on); `status.identity.features` lists the feature switches that are on.
- **DSH's compatibility check skips plugins silently.** If the DSH version is outside the range this package declares, the whole plugin is not loaded and the desktop app reports nothing. You can tell because after a DSH restart the start time in `local-bridge.status.json` has not changed and she has no `im_send`. Compare the DSH version with `engines` in this package's `package.json`.

## Security model

In one line: **if we cannot tell whose words these are, treat them as someone else's; if we cannot tell whether something may be shown, do not show it.**

- **Author marks**: every message entering her session is marked as the owner's, someone else's, or the owner's message carrying someone else's words. The gate, the helper, eyes/ears/mouth and her body in games all decide from this.
- **Recognizing the owner on QQ**: being listed in dsh-onebot-qq's `adminUsers` is not enough. The owner's QQ private chat counts as the owner's; anywhere else (groups, other private chats) every envelope and every plain-format header in the message must carry the owner number from the identity config. If one segment carries another number (for example when queued group messages are merged and someone else's line is folded in), or no segment can be recognized at all, the message counts as someone else's. Each such downgrade is counted in `status.groups.adminNotOwner`.
- **Gate**: in group and guest turns, tools that can dig up old conversations or reach this computer are blocked. An unreadable switch means `enforce`; the allow list contains only `acp_status` by default. fish-ledger is the main judge; the bridge is the fallback.
- **Evidence ledger**: pointers, ids and salted hashes only, never text, stored where her tools cannot reach.
- **Path gate**: her file tools cannot touch the ledger, the bridge state directory, her identity copy or `privateDirs`.
- **Resolve, then judge URLs**: fetching pages and saving stickers only go to public hosts.
- **Recall tombstones**: recalled messages disappear from every view she gets; tombstones only accumulate.
- **Companion-specific features off by default, tool names hidden.**

Details and limits: [Gate and ledger](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/bridge/gate-and-ledger.md), [Audience gate](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/audience-gate.md), [Known limitations](https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/known-limitations.md) (Chinese). Report security issues privately as described in [SECURITY.md](https://github.com/mochi-fish/fish-sessionless/blob/main/SECURITY.md).

**The state directory contains chat text** (recent group lines, debounced messages, the teaching queue, and so on). She cannot reach it; other programs on this computer can. Treat backups and syncs of it as chat logs.

## Before upgrading upstream plugins

The bridge recognizes some text from dsh-fish, dsh-onebot-qq, dsh-meme, dsh-memewiki and dsh-doubao-painter verbatim. If upstream changes a single character, that part of the bridge silently stops working. Before upgrading them, run `packages/fish-bridge/tools/anchor-check.mjs` from the repository against the unpacked new package (arguments are described at the top of the file) and upgrade only when it exits 0. The tool lives in the repository, not in the npm package.

## Uninstalling

1. Write `{"ms":0}` into `local-bridge.debounce.json` in the state directory and wait until held messages are delivered. If teaching mode is on, switch it off in the panel first.
2. Stop DSH, remove the `id: fish-bridge` insert line from `cordis.patch.yml`, start DSH again.
3. The state directory and the ledger are not deleted. heard entries written into dsh-fish's event stream cannot be removed.

## Tests

Tests live in the repository (`packages/fish-bridge/test/`) and are not in the npm package. In `packages/fish-bridge`, run `npm run build`, then `npm test`: the tests exercise the built `dist/fish-bridge.mjs`, one child process per test file; the runner sets `FISH_BRIDGE_TEST=1` itself and points `DSH_HOME`, `DSH_FISH_HOME` and the identity config at fresh directories under the system temp directory, removed afterwards. Do the same if you write your own tests. **Never hand a state directory that is in use to the tests**: they delete and rewrite files in it.

## License

MIT, see [LICENSE](./LICENSE).

For the upstream text the bridge recognizes verbatim (dsh-fish, dsh-onebot-qq, dsh-meme, dsh-memewiki, dsh-doubao-painter, nowledge-mem-deepseek-harness, dsh-computer-use-win, DSH) and the parts of the mai_replier model card copied for the replier, see [THIRD-PARTY-NOTICES](./THIRD-PARTY-NOTICES) for sources and full license texts. The idea of sending one paragraph as several messages comes from [MaiBot](https://github.com/MaiM-with-u/MaiBot); the code is our own.

This project is not affiliated with DeepSeek or the DSH project.
