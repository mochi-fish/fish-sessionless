![fish-sessionless](docs/assets/banner.jpg)

<div align="center">

<sub>Banner artwork generated from the original "Big Fat Fish" character design and released under MIT.</sub>

<br>

<a href="./README.md">简体中文</a> ｜ **English**

<br>

<div>
<a href="https://github.com/mochi-fish/fish-sessionless/actions/workflows/ci.yml"><img src="https://github.com/mochi-fish/fish-sessionless/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
<a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-2A78D6?style=flat-square" alt="License: MIT"></a>
<a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-22.15%2B-1BAF7A?style=flat-square&logo=node.js&logoColor=white" alt="Node.js 22.15+"></a>
<a href="https://github.com/deepseek-ai/deepseek-harness"><img src="https://img.shields.io/badge/Host-DSH-3F4F59?style=flat-square" alt="Host: DSH"></a>
<a href="https://baka.studio/p/sessionless-architecture/"><img src="https://img.shields.io/badge/Design_Spec-sessionless--architecture-EB6834?style=flat-square" alt="Design Spec"></a>
</div>

<br>

<a href="https://baka.studio/p/sessionless-architecture/">Original Interactive Spec</a> ｜
<a href="docs/en/README.md">English Summary</a> ｜
<a href="docs/zh/README.md">Chinese Docs (Canonical)</a> ｜
<a href="docs/architecture/index.html">Visual Architecture Page</a> ｜
<a href="docs/adr/README.md">ADRs</a> ｜
<a href="SECURITY.md">Security</a>

</div>

---

**`fish-sessionless`** is a **"sessionless" architecture** for long-lived companion agents — ***one life history, carrying only what fits the audience in front of her***. Every integration sits strictly on the plugin hooks of **DSH** (built on DeepSeek Harness) without patching the host. By default, the companion is named "大肥鱼" (*Big Fat Fish*), inherited from **[`mochi-fish/dsh-fish`](https://github.com/mochi-fish/dsh-fish)**.

📐 **[Read the Original Interactive Design Specification (baka.studio)](https://baka.studio/p/sessionless-architecture/)** — Features interactive per-audience flow diagrams, Main Chain vs. Audience Chains, the four-layer memory stack, commitment item cards, epoch volume handoff, and clean-room design notes across 20+ surveyed repositories.

> [!NOTE]
> **For everyone, in any combination.** The eight DSH plugins can be installed alone or together in any mix, and all 255 combinations are tried automatically every day. See [pick your plugins](docs/en/plugins.md).
>
> Still early: interfaces and file formats will change, and each CHANGELOG says what changed. Versions are listed in [`packages/`](packages/README.md). Companion-specific features are all off by default, with their tool names hidden. Chinese documentation ([`docs/zh/`](docs/zh/README.md)) is canonical.

<p align="center">
  <img src="docs/assets/architecture.svg" alt="fish-sessionless River Flow and Audience Chains" width="100%">
</p>

## 🎯 Four Structural Tensions & Three Iron Rules

When a companion lives along **one continuous life timeline** while interacting with **her owner in private DMs, group-chat members, and visiting guests**, four problems appear immediately:

- **Cross-Audience Context Bleed** — Without per-audience assembly, group-chat requests carry raw private DM history straight into the model context.
- **Unbounded Tool Reach** — Calling search, recall, or file tools during a group or guest turn can surface private conversations meant only for the owner.
- **Distorted Summaries & Zombie To-Dos** — Coding-style compression prompts drop people, promises, and dates; auxiliary-model ghostwriting erases her voice, while canceled plans get copied across summaries dozens of times.
- **Unbounded Timeline Growth** — Months of history swell per-request token cost and risk hitting image/window walls or thinking-block drift when switching models.

Every mechanism in `fish-sessionless` upholds **three non-negotiable rules**:

1. **One Life History** — Never split her into disconnected per-room bots; whether a turn runs on the Main Chain or an Audience Chain, every reply lands back into the same main log.
2. **Owner Turns Stay Unrestricted** — Owner DMs, desktop chats, and self-wake turns run on the **Main Chain** with the full main volume and zero extra friction.
3. **Group & Guest Turns Fail Closed** — Unresolved audience, missing config, or gate errors always evaluate to **deny**; if an Audience Chain cannot be assembled cleanly, the turn is held rather than leaked.

## 🧱 Core Architecture

### 1. Main Chain vs. Audience Chains
| Dimension | Main Chain (Owner / Desktop / Self-Wake) | Audience Chains (Group / Guest Turns, `P2`) |
|---|---|---|
| **Contents** | Full main volume: recent verbatim turns + her self-written fold blocks | Only recent turns and approved summaries visible to that specific group or guest; **excludes private DMs and any summary/note written while she could see private DMs** |
| **Cache Discipline** | Standard request rewrites | **Forward-only assembly from empty** per audience — never mutates or deletes messages mid-prefix (preserving 90%+ prompt-cache hits) |
| **Where Replies Land** | **The single DSH main log** | **The single DSH main log** (and never traverses parent-volume links) |

### 2. Four-Layer Memory Stack: *"Folded Never Means Deleted"*
1. **Active Request View**: Thin per-turn slice assembled for the current audience within the token water level (e.g., 256k).
2. **Derived Layer**: Her self-written fold blocks, commitment item cards (`P4`), volume handoff packs (`P5`), and notes — permitted audience equals the **intersection** of source audiences (or her visibility ceiling at write time).
3. **Out-of-Band Evidence Ledger (`P0+`)**: Append-only JSONL outside model and tool reach storing **only pointers, message IDs, and salted HMAC hashes — zero raw text**, independently cross-checked across bridge, `fish-ledger`, and proxy.
4. **Read-Only Raw Source Layer**: DSH session logs, `dsh-fish` event streams, `trillion-context` raw store, and platform message IDs — immutable and recoverable via three gated paths after audience-gate and tombstone checks.

### 3. Phased Rollout Layers (`P0` – `P6` · `W` · `G2`)
Each layer ships, verifies, and rolls back independently:
- **`P0` Evidence Ledger** → Envelope tagging (`-a / -m / -x`) & outbound manifest hash reconciliation with zero visible change to her.
- **`P0.5` Fail-Closed `heard`** → Dry-run counting first; writes owner utterances into her event stream only when `P1` enforce mode is active.
- **`P1` Audience Tool Gate** → Blocks memory-reaching tools on group/guest turns (`fish-ledger` primary + bridge fallback; audited for zero owner false-positives before switching `audit → enforce`).
- **`W` Water Level & Self-Folding** → Per-session water level (256k), Chinese nudges, real-usage truncate gate, and host-image folding — strictly self-written (`noGhostwrite`).
- **`G2` Verbatim Recall & Multi-Model** → CJK unigram+bigram BM25 + `around` expansion, execution-time relative-date notes, per-model input windows, and post-switch truncation hold.
- **`P2` Per-Audience Request Assembly** → Dedicated forward-only Audience Chains and outbound recipient verification.
- **`P3` / `P3.5` Delivery Ledger & Tombstones** → Pre-send `in-flight` platform ID logging (uncertain sends recorded honestly as unknown, never blindly resent) and monotonic backup-external withdrawal tombstones.
- **`P4` / `P5` / `P6` Commitment Cards, Volume Handoff & Optional Mem Filtering** → Rule-extracted promise states with 7-day shelving, read-only volume rollover with parent-chain lookup, and audience-filtered external memory.

## 📦 Repository Contents & Release Batches

| Path | Status | Description |
|---|---|---|
| [`docs/`](docs/en/README.md) | ✅ Available | [English summary](docs/en/README.md), [7 canonical Chinese docs](docs/zh/README.md), [14 ADRs](docs/adr/README.md), [bridge module docs](docs/zh/bridge/README.md) (Chinese, 12 pages), and static [Visual Architecture Page](docs/architecture/index.html) |
| [`packages/config`](packages/config/) | ✅ Available | npm [`@mochi-fish/config`](packages/config/package.json) · Shared identity config loader (owner IDs, forms of address, companion name, main session matcher, ledger root; schema 2 adds the bridge section read via `bridgeView`); fails closed to "no owner" |
| [`packages/fish-pack-zh`](packages/fish-pack-zh/) | ✅ Available | npm [`@mochi-fish/fish-pack-zh`](packages/fish-pack-zh/package.json) · Chinese compression & recall rule pack (sub-block directory, inline `offset`/`limit` pagination, UTC+9 date headers, audience & tombstone filtering notes; the npm package ships a prebuilt `dist/`, from source run `build.mjs`) |
| [`packages/reldate`](packages/reldate/) | ✅ Available | npm [`@mochi-fish/reldate`](packages/reldate/package.json) · (`RELDATE_VERSION = '3'`) Deterministic Chinese relative-date inline annotator (pure integer calendar math, context-aware skips, and event-time anchors) |
| [`packages/ledger-core`](packages/ledger-core/) | ✅ Available | npm [`@mochi-fish/ledger-core`](packages/ledger-core/package.json) · Zero-dependency evidence ledger core (salted HMACs, channel pseudonyms, `'owner'` canonical reader derivation with legacy-row compatibility, single-writer lease append log, and 3-way reconciliation) |
| [`packages/audience`](packages/audience/) | ✅ Available | npm [`@mochi-fish/audience`](packages/audience/package.json) · Pure-function audience reducer & tool gate (parameter-level media/path checks with a media-name table fed only by structured attachments, DNS-first `url-public` verification, `qq` ops row, canonical `'owner'` role key with legacy alias compatibility) |
| [`packages/fish-ledger`](packages/fish-ledger/) | ✅ Available | npm [`@mochi-fish/fish-ledger`](packages/fish-ledger/package.json) (`dsh plugin --profile <name> add @mochi-fish/fish-ledger`) · DSH ledger & audience-gate plugin (writes nothing and blocks nothing until a ledger root is configured; next to the bridge it takes its root from the same identity config; async zero-plaintext ledger writer, daily usage rollups, `P1` tool gate, `url-public` DNS check, monotonic withdrawal tombstones, and endogenous `readers <= currentAudience` post-filtering) |
| [`packages/fish-bridge`](packages/fish-bridge/) | ✅ Available | npm [`@mochi-fish/fish-bridge`](packages/fish-bridge/package.json) · The "bridge" DSH plugin: one session for every channel, author marks, inbound debounce, the bridge side of the tool gate, evidence ledger, resolve-then-judge URLs, recall tombstones, request-time rewrites; approval panel in the same package; all feature switches off by default (companion-specific ones also hide their tool names). Source is kept as slices and shipped as one built file ([ADR 0014](docs/adr/0014-bridge-source-as-slices.md)) |
| [`packages/fish-telegram`](packages/fish-telegram/README_en.md) | ✅ Available | npm [`@mochi-fish/fish-telegram`](packages/fish-telegram/package.json) · Telegram DMs and allowlisted groups with topics, replies, photos, animated stickers and a local pairing panel. |
| [`fish-live`](https://github.com/mochi-fish/fish-live) | ✅ Available (separate repository) | npm [`@mochi-fish/fish-live`](https://www.npmjs.com/package/@mochi-fish/fish-live) · Live streaming: Bilibili danmaku in, queued speech out, a stage page for OBS (optional Live2D), a local control panel, and Minecraft or RimWorld on stream |
| [`packages/fish-subagent`](packages/fish-subagent/) | 🧪 New | npm [`@mochi-fish/fish-subagent`](packages/fish-subagent/package.json) · Safe use of DSH's built-in subagents: workers can only look things up, what they bring back is marked as relayed, and turns started by other people cannot spawn any |
| [`packages/fish-skills`](packages/fish-skills/) | 🧪 New | npm [`@mochi-fish/fish-skills`](packages/fish-skills/package.json) · Lets her write small skills of her own; each one is enabled only after the owner approves that exact content. Skills you already had keep working in your own sessions |
| [`packages/fish-minecraft-bot`](packages/fish-minecraft-bot/) | ✅ Available (not on npm) | `v0.1.0` Minecraft bot process (mineflayer) for the bridge's Minecraft activity, with a token-protected loopback API; mineflayer is pinned to a GitHub commit, so it goes to npm once mineflayer releases that commit |
| [`tools/privacy-scan`](tools/privacy-scan/) | ✅ Available | npm `@mochi-fish/privacy-scan` (CLI `privacy-scan`) · `v0.3.0` Multi-view working-tree & Git-history privacy/fingerprint scanner |
| [`tools/`](tools/README.md) | ✅ Available | Operational guards: `model-switch-check`, `proxy-ready`, `netguard`, `offline-guard`, `run-exclusive`, `scratch-guard` |
| [`evals/open-book-eval`](evals/open-book-eval/) | ✅ Available | Synthetic-world open-book memory eval & multi-protocol forwarder sandbox with blind locks and egress privacy gates |
| [`evals/recall-eval`](evals/recall-eval/) | ✅ Available | Synthetic event-stream & diary recall benchmark ruler |
| [`evals/speed`](evals/speed/README.md) | ✅ Available | Benchmarks: time added to each turn, whether recall finds the right line, whether anything leaks to the wrong audience. Run `node evals/speed/run.mjs` (a minute or two); results can be saved and compared |
| [`evals/memory-bench`](evals/memory-bench/README.md) | ✅ Available | Memory benchmark: given a question, is the right old line among the first few results. Ships its own Chinese questions; also runs LoCoMo, BEAM, PerLTQA and LongMemEval, and compares with dsh-fish, trillion-context and MEMTLE. `node evals/memory-bench/run.mjs`, a few seconds |
| [`evals/whole-exam`](evals/whole-exam/README.md) | 🧪 New | Memory exam for the whole setup: with every plugin installed, she lives through six made-up days and answers forty-eight questions on the seventh, next to plain DSH and DSH with only dsh-fish. Uses a fake model by default, which costs nothing and estimates what a real run would cost; with a real model there is a spending cap |
| [`recorder/`](recorder/README.md) | ✅ Available | npm `@mochi-fish/onebot-recorder` (CLIs `onebot-recorder`, `onebot-recorder-dump`) · `v0.1.0` Standalone OneBot raw-frame & SHA-256 media archive recorder (zero third-party proto files) |
| [`deploy/linux-docker/`](deploy/linux-docker/README.md) | 🧪 Reference deployment | One companion on a Linux server: DSH host, fixed forwarder and egress proxy in three containers plus a separately started OneBot; scripts for image build, package fetch, config, upgrade, rollback, emergency stop and monitoring. This version combination has not yet run end-to-end on a real Docker host |

## 🚀 Quick Start & Verification

Start with [pick your plugins](docs/en/plugins.md): how to install each one, what combinations add, and what to do when nothing happens. Coming from an older setup, see the [migration guide](docs/zh/plugin-migration.md) (Chinese). To check an existing installation, [download the standalone profile checker](https://github.com/mochi-fish/fish-sessionless/releases/tag/profile-check-v0.1.0), extract the ZIP and run the following command with your profile name and Harness version.

```sh
node ./profile-check.mjs --profile <your profile> --dsh-version <your DSH version>
```

The checker reads the selected profile without loading plugins or changing settings. To run from a source checkout instead, use `npm ci --prefix tools --ignore-scripts` at the repository root, then replace `./profile-check.mjs` with `tools/profile-check.mjs` in the command above.

Requires **Node.js 22.15 or newer** (`engines.node` of `tools/` is `>=22.15`; also run on 26). To use a single package, install it from npm (release flow: [docs/zh/npm-release.md](docs/zh/npm-release.md)):

```bash
npm install @mochi-fish/reldate
npx @mochi-fish/privacy-scan --git . --head-only
dsh plugin --profile <name> add @mochi-fish/fish-ledger
```

Run the tests from source (`node --test`, zero external test-runner dependencies):

```bash
git clone https://github.com/mochi-fish/fish-sessionless.git
cd fish-sessionless

node --test "packages/config/test/*.test.mjs"
node packages/reldate/test-reldate.mjs
node packages/fish-pack-zh/test/test-pack.mjs
node --test "packages/ledger-core/test/*.test.mjs"
node --test "packages/audience/test/*.test.mjs"
node --test "packages/fish-ledger/test/*.test.mjs"

# bridge: build the single file, then test; the runner sets FISH_BRIDGE_TEST=1 and uses system temp directories only
cd packages/fish-bridge && npm run build && npm test && cd ../..

npm ci --prefix tools   # tools/ has its own dependencies; install them once
node --test "tools/privacy-scan/test/*.test.mjs"
node tools/test/run-all.mjs
node recorder/test/test-recorder.mjs
```

## 🤝 Contributing, Security & License

- See **[CONTRIBUTING.md](CONTRIBUTING.md)** and report security issues privately via **[SECURITY.md](SECURITY.md)** (GitHub Security Advisories).
- **[MIT License](LICENSE)** across all code, docs, and original assets.
- Uses **[billion-context](https://github.com/ranxianglei/billion-context)** (including parts of **[acp-kernel](https://github.com/ranxianglei/acp-kernel)**), attributed per its license terms; full notices in **[THIRD-PARTY-NOTICES](THIRD-PARTY-NOTICES)**. Unaffiliated with DeepSeek or DSH.
- The bridge recognizes verbatim text from dsh-fish, dsh-onebot-qq (BSD-3-Clause), dsh-meme, dsh-memewiki, dsh-doubao-painter, nowledge-mem-deepseek-harness, dsh-computer-use-win and DSH (section names, a few sentences of tool descriptions, error messages, labels) in order to work with them, and the replier copies the general rules and prompt layout from the [mai_replier model card](https://huggingface.co/tcmofashi/mai_replier-9b-v2p1) (Apache-2.0). Sources and full license texts are in **[THIRD-PARTY-NOTICES](THIRD-PARTY-NOTICES)**. Sending one paragraph as several messages, and two headings in the replier prompt, follow ideas from [MaiBot](https://github.com/MaiM-with-u/MaiBot); the code is our own.

<br>

<div align="center">

_One life history, carrying only what fits the audience in front of her._

<br>

<a href="https://github.com/mochi-fish">
  <img src="https://avatars.githubusercontent.com/u/359321332?v=4" width="56" alt="mochi-fish" />
</a>

</div>
