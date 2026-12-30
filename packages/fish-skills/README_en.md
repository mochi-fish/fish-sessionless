# fish-skills

[简体中文](./README.md) | **English**

Let the dsh-fish companion write down things she does often as small skills. They only work after the owner approves them.

DSH scans several skill folders and activates anything new on the next step without asking. She reads live chat and messages from other people, and she has a command line. So this plugin sets one rule for her sessions: **a skill either ships with DSH or a plugin, or the owner approved it. Everything else is invisible.**

- **She writes drafts** to `~/.dsh-fish/home/skill-drafts/<name>/SKILL.md`. Scripts go in the same folder. The built-in skill `my-skills` tells her how.
- **The owner approves.** The 大肥鱼 console in the DSH sidebar gets a page called 「技能」 (skills), and the sidebar shows how many are waiting. The page shows the full content, marks changed lines, and spells out invisible characters like `⟦200B⟧`. Click 「启用」 and she can use the skill right away, no restart needed.
- **Approval covers the content you saw.** The whole skill is copied at that moment and only the copy is used. Later edits to the draft change nothing until you approve again. Scripts run from a copy in `~/.dsh/fish-approved/`, which is checked and restored before every run.
- **Turn it off any time.** Click 「停用」 and it is gone on her next step. The draft stays.

The plugin adds no tools and does not touch the system prompt, so installing, approving and disabling never rebuild the prompt cache.

## Your own sessions

Sessions you open in other projects don't follow her rule:

- Project skills (`.dsh/skills`, `.agents/skills`) work as usual.
- In the personal skill folders (`~/.dsh/skills`, `~/.agents/skills`), skills that **were there before you installed this plugin** work as usual. New or changed ones need one approval on the 「技能」 page.
- Approved skills work in every session.

The list of existing skills is recorded on the first start, and both name and content must match. If you upgraded from 0.1.0 there is no such list, so everything in the personal folders needs approval. The top of the 「技能」 page explains how to record a new one. Extra skill folders set in the DSH config (`customSkillDirs`) are not on the list and need approval too.

Her rule covers the main session, sessions it delegates to, sessions where she is out or has taken over, sessions opened inside her home folder, the `fish-bridge` helper, sessions that have ever received a message from QQ, Telegram or a live stream (your own QQ messages count too, because they cannot be told apart), and sessions without a known working directory. If dsh-fish is installed but the main session cannot be identified, every session follows her rule until it can, and the settings page says so.

To apply one rule to every session, set `everywhere: true` in the plugin config.

## She cannot approve for herself

- Requests without a DSH login or from another website are refused. So are approvals while she, a session she delegated to, or the bridge helper is busy: she can move the mouse and send web requests, but only during her own turns.
- If the content changed after you looked, the click does not count. Refresh and look again.
- Approvals and the list of existing skills are stored in `~/.dsh/fish-skills/`. File-writing tools and command lines are blocked from it in every session. If the record was edited by hand, the next start disables everything and the page says so.
- Her file-writing tools and command line are also blocked from `.dsh/skills` and `.agents/skills`, so nothing she writes ends up in your sessions.
- Drafts cannot be touched in turns that contain live chat, group members or guests. See [`audience`](../audience/).

## Install

Needs DSH 0.4.0-rc.1 or newer.

```bash
dsh plugin --profile <your profile> add @mochi-fish/fish-skills
```

The desktop app uses the profile `desktop`. DSH installed from npm usually uses `web`. Restart DSH afterwards.

If `npm view @mochi-fish/fish-skills version` reports E404, the package is not on npm yet. Install it from the repository:

```bash
git clone https://github.com/mochi-fish/fish-sessionless
dsh plugin --profile <your profile> add "<absolute path to the repository>/packages/fish-skills"
```

This links to the folder, so keep the repository where it is, including `packages/audience` and `packages/config`. To update, `git pull` and restart DSH. To switch to the npm package later, run the first command again.

The main session needs the tools `skill` and `write`. The top of the 「技能」 page says how to add whichever is missing:

- `skill` lets her use approved skills. In 大肥鱼 → 插件 in the DSH sidebar, under 「她能用的工具」 (allowed tools), turn on 「插件报上来的工具自动放行」 (allow tools reported by plugins, off by default), or add `skill` there.
- `write` lets her write drafts. It can create and change any file on this computer, not just drafts, so it is never added automatically. Add it yourself to the allowed tools (「她能用的工具」) in 大肥鱼 → 插件 in the DSH sidebar. If QQ or live streaming is connected, install `fish-bridge` first, or `fish-ledger` with an identity file, so it is blocked in turns where other people speak. You can also leave it out, write the drafts into that folder yourself, and approve them on the page.

She sees none of the skills already in the skill folders. They are listed on the 「技能」 page as 「别处找到的」 (found elsewhere). Enable one and she can use it. From then on the copy in the drafts folder counts, so edit it there. Project skills are only listed while a session in that project is open.

Text files only, up to 50 files and 200,000 characters per skill. Images and other files that cannot be shown on the page are refused. To use such a skill in your own sessions, put it in the project's `.agents/skills`.

## Works with other plugins

| Installed together | What happens | What you need to do |
|---|---|---|
| [`dsh-fish`](https://github.com/mochi-fish/dsh-fish) | Tells the plugin which session is the main one, even if the data folder was moved. Drafts live in its data folder | Under the allowed tools, turn on 「插件报上来的工具自动放行」 or add `skill` (1.4.6 and older do not have the switch, so add it). Always add `write` yourself |
| No dsh-fish | There is no session of hers, so only newly added personal skills need approval | Nothing |
| [`fish-bridge`](../fish-bridge/) | In turns caused by QQ or Telegram messages from others she can neither use skills nor touch drafts | Use 0.3.0 or newer. Older versions hide `skill` and have no switch for it |
| [`fish-subagent`](../fish-subagent/) | Sessions she delegates to have no `skill` tool | Nothing |
| [`fish-ledger`](../fish-ledger/), [`fish-live`](https://github.com/mochi-fish/fish-live) | Drafts cannot be touched in turns where other people speak | Nothing |

## Configuration

Everything is optional.

| Name | Default | Description |
|---|---|---|
| `fishHome` | Found automatically | The dsh-fish data folder, the one containing `home.json`. By default the same order as dsh-fish is used: `root` in its config, `DSH_FISH_HOME`, the `~/.dsh-fish-location.json` left behind by a move, then `~/.dsh-fish` |
| `everywhere` | `false` | `true` applies her rule to every session |

## Known limits

- She can always read her own drafts and follow them. This plugin controls what appears in the skill list by itself.
- Only skills are covered, not `AGENTS.md`, memories or notes.
- Paths in commands are recognised by their text, so some are missed. If she has full access to the computer she can also change the plugin or the DSH config.
- When a session works on another machine, skills in that machine's personal folders are neither visible nor listed. Project skills work.
- Without this plugin, or if DSH skips it, DSH behaves as it always did: anything written to `~/.dsh/skills` takes effect. Drafts and approved copies do not.

Tests: `node --test "packages/fish-skills/test/*.test.mjs"`. Against a real DSH with a mock model:

```bash
node tools/host-check.mjs --dsh 0.4.0-rc.1 --plugin @ssamurias/dsh-fish@latest --plugin packages/fish-skills
```

Changes are listed in [CHANGELOG.md](./CHANGELOG.md) (Chinese).
