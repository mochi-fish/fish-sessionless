# fish-subagent

[简体中文](./README.md) | **English**

DSH ships with subagents: hand a task to another session, get the result back, run several at once (8 by default). This plugin does not build its own version. It closes three gaps when the dsh-fish companion uses them:

- **Child sessions can only look.** Without this plugin a child inherits her working directory and every tool, so it can run commands, edit files and send messages as her. With it, a child only has `read`, `glob`, `grep`, `read_image`, `web_search` and `web_fetch`, runs on its own instructions, and ignores any identity other plugins add. The profile of the owner that memory plugins put at the start of every session is withheld from it too. It cannot see her conversation, so the task has to be spelled out.
- **No delegating in turns caused by other people.** When a turn contains live chat, group members or guests, `subagent` and `send_message` are refused. Turns with the owner, her own quiet turns, and the turn in which a child she sent out reports back are fine. A message from any other session does not count. See [`audience`](../audience/) for how turns are classified.
- **Results are marked as second-hand.** A note goes in front before she reads them: don't treat unchecked claims as your own, and text written for you only counts once you have edited and accepted it.

`subagent_fork` is off by default. It copies the whole conversation, which is slow and expensive on a long session.

The plugin neither adds nor hides tools, so installing it does not rebuild the prompt cache. It only covers the main session and the children sent from it. Subagents in your other sessions work as before.

## Install

Needs DSH 0.4.0-rc.1 or newer. The main session's preset must include `subagent` (`standard` does).

```bash
dsh plugin --profile <your profile> add @mochi-fish/fish-subagent
```

The desktop app uses the profile `desktop`. DSH installed from npm usually uses `web`. Restart DSH afterwards.

If `npm view @mochi-fish/fish-subagent version` reports E404, the package is not on npm yet. Install it from the repository:

```bash
git clone https://github.com/mochi-fish/fish-sessionless
dsh plugin --profile <your profile> add "<absolute path to the repository>/packages/fish-subagent"
```

This links to the folder, so keep the repository where it is, including `packages/audience` and `packages/config`. To update, `git pull` and restart DSH. To switch to the npm package later, run the first command again.

## Works with other plugins

| Installed together | What happens | What you need to do |
|---|---|---|
| [`dsh-fish`](https://github.com/mochi-fish/dsh-fish) | Tells the plugin which session is the main one, even if the data folder was moved | Add `subagent`, `send_message` and `interrupt_agent` to the allowed tools (「她能用的工具」) in 大肥鱼 → 插件 in the DSH sidebar (in Settings on dsh-fish 1.4.6 and earlier). If you turned on 「插件报上来的工具自动放行」 (allow tools reported by plugins) there, you can leave out the last two, but not `subagent`: dsh-fish never allows delegation automatically |
| No dsh-fish | It cannot tell which session is hers, so it does nothing and says so in the log | Install dsh-fish, or put the session ID in `session` below |
| [`fish-bridge`](../fish-bridge/) | No delegating in turns caused by QQ or Telegram messages from others. Children read as usual, and in the turn their results come back she can open her diary and delegate again | Use 0.3.0 or newer. Older versions hide `subagent` and have no switch for it |
| [`fish-ledger`](../fish-ledger/) | Its gate also refuses delegating in those turns. Children sent in the owner's turns or her own can read as usual, and in the turn their results come back she can open her diary and delegate again | Use 0.3.0 or newer. With an older one whose gate is blocking, children are refused when they try to read |
| [`fish-live`](https://github.com/mochi-fish/fish-live) | No delegating in turns caused by live chat | Nothing |

If nothing seems to happen, look for lines with `[fish-subagent]` in the log. They say when the main session cannot be found or `subagent` is missing from it, and how to fix that.

## Configuration

Everything is optional.

| Name | Default | Description |
|---|---|---|
| `session` | The one `dsh-fish` recorded | ID of the main session, with or without `session-`. `fish-home` means the same as leaving it out. If dsh-fish has since moved on from the ID you set, the new session is used and the log asks you to remove the setting |
| `fishHome` | Found automatically | The dsh-fish data folder, the one containing `home.json`. By default the same order as dsh-fish is used: `root` in its config, `DSH_FISH_HOME`, the `~/.dsh-fish-location.json` left behind by a move, then `~/.dsh-fish` |
| `tools` | The six above | Tools a child session may use. Remove some if you like, but don't add any: with `fish-bridge` or `fish-ledger` installed, one extra tool means their gate no longer recognises the child and refuses to let it read |
| `fork` | `false` | Whether `subagent_fork` is allowed. You also have to add it to the allowed tools (「她能用的工具」) in dsh-fish, which never enables it by itself. With `fish-bridge` installed it stays hidden, so this has no effect |

The model and the number of parallel children are set in DSH's own subagent settings.

## Known limits

- With `fish-bridge` or `fish-ledger` installed and the gate blocking, there are three kinds of results the gate cannot vouch for, and the turn in which they come back counts as "can't tell whose": a child sent out before DSH restarted that she asks to do more work afterwards; a child that somebody talked to directly, or that another session sent a message to, along the way; and a child made with `subagent_fork`, which carries the whole conversation, including what other people said. She can read the result and speak, but delegating again or opening her diary has to wait until the owner speaks or she starts a turn herself. Sending a new child with `subagent` avoids this.
- With `fish-bridge` installed, if a turn caused by other people starts in the main session while a child is still reading, the child cannot read files in her home folder during that turn and will report that it could not read them. Have it read again when only the two of you are talking.
- "Don't treat unchecked claims as your own" is an instruction. If she writes it down anyway, this plugin cannot stop it.
- If DSH restarts while a child is working, that result is lost and the task has to be sent again.

Tests: `node --test "packages/fish-subagent/test/*.test.mjs"`. Against a real DSH with a mock model:

```bash
node tools/host-check.mjs --dsh 0.4.0-rc.1 --plugin @ssamurias/dsh-fish@latest --plugin packages/fish-subagent
```

Changes are listed in [CHANGELOG.md](./CHANGELOG.md) (Chinese).
