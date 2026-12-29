# fish-sessionless: English summary

The Chinese documents in [`docs/zh/`](../zh/README.md) are canonical. This page is a short summary. To choose and install plugins, see [Pick any plugins, in any combination](plugins.md). Still early: formats and layout will change.

## The problem

A long-lived companion agent (by default called 「大肥鱼」, the name used by the upstream dsh-fish project) has one life timeline, but talks to several kinds of people: its owner in private chat or on the desktop, group chats, guests in private chat, and itself when it wakes up on its own. Keeping all of this in one session is simple and keeps the companion "one person", but:

1. In a group turn, the model request still carries the owner's private history.
2. Memory tools (search old blocks, expand them, read the event stream) can pull private material into a group turn.
3. After compression, summaries can be wrong, stale, unused, or missing.
4. History keeps growing, so every request gets bigger and more expensive.

## The approach

Do not split the companion into one session per room. Add things next to the session instead:

| Part | What it does |
|---|---|
| One life timeline | The companion lives in one session. Replies from every channel land in the same log. |
| Evidence ledger | Append-only, written by three writers (bridge, ledger plugin, compression proxy), each in its own directory. One row per piece of material: where the original lives, who said it, who relayed it, who may read it, when it happened, when it was learned. Only ids, pseudonyms, keyed HMACs, sizes and counts; never raw text. Stored outside anything the model or its tools can read. |
| Audience gate | Each turn is classified (open / gate / watch) from the message envelope, not by the model. In group and guest turns, tools that can reach the past are denied by default; only tools checked one by one are allowed. Unknown tools are denied. The gate fails closed for group and guest turns and never adds restrictions to owner turns. Modes: off, audit, enforce, read from a switch file on every call. |
| Water level | A per-session cap on how much history a request carries, enforced in a forked compression proxy. When the cap is crossed, the companion is asked to compress on its own; no other model writes summaries for it. Emergency truncation only acts on provider-reported usage. |

Three invariants: the companion has one life history; owner turns keep working as before; group and guest turns fail closed.

## Phases

P0 ledger only → P0.5 owner's words into the companion's "heard" record (count only until the gate enforces) → P1 tool gate (audit first, then enforce) → P2 per-audience request assembly and outbound checks → W water level (independent of the ledger) → P3 delivery ledger → P3.5 tombstones → P4 item cards for promises and their changes → P5 volume rotation with a hand-off package → P6 optional external memory recall.

## Shipped contents

Versions are listed in [`packages/README.md`](../../packages/README.md). Docs and architecture page, shared identity config, deterministic relative-date annotator (`reldate`), ledger core, audience reducer & DNS-first `url-public` gate, the `fish-ledger` DSH plugin (including monotonic tombstones and endogenous `readers <= currentAudience` post-filtering; it writes nothing and blocks nothing until a ledger root is configured), the Chinese rule pack for the compression proxy, tools (privacy scan, model-switch guard, offline guard, test queue), evals on synthetic data only, and a OneBot recorder (without any protocol definition files). The packages and the two CLIs (`privacy-scan`, `onebot-recorder`) are published on npm under `@mochi-fish/`. The compression proxy we use is [`trillion-context`](https://github.com/mochi-fish/trillion-context), a companion-oriented fork of billion-context (npm package `@mochi-fish/trillion-context` from `1.0.0`, the fork's own version line on top of upstream billion-context `0.1.213`; the earlier `v0.1.213-fish.1129` is a GitHub release under the old package name). The bridge, [`@mochi-fish/fish-bridge`](../../packages/fish-bridge/README_en.md), is public too: it recognizes who is speaking, routes every channel into one session, rewrites requests and sends replies; together with dsh-fish and dsh-onebot-qq it makes a working chat system. Companion-specific features are all off by default, with their tool names hidden. Bridge module docs (Chinese): [`docs/zh/bridge/README.md`](../zh/bridge/README.md).

## Requirements

Each plugin states the DSH versions it supports in `engines.dsh` of its `package.json`; the host skips a plugin outside that range. Today that is 0.2.2-rc.5 up to, but not including, 0.5 (`fish-subagent` and `fish-skills` need 0.4). QQ also needs dsh-onebot-qq; its newest release does not yet declare DSH 0.4, see the [bridge README](../../packages/fish-bridge/README_en.md). Upstream billion-context 0.1.213 or later can replace trillion-context, without the water level. Node 22 for tests (`node --test`).

## Reference deployment (Linux + Docker)

[`deploy/linux-docker/`](../../deploy/linux-docker/README.md) runs one companion on a Linux server: DSH, a fixed forwarder and an egress proxy in three containers, plus a separately started OneBot. Scripts cover image build, package fetch, home setup, config, upgrade, rollback, emergency stop and a read-only monitor. That exact version combination (DSH 0.2.3-alpha.2) has not yet been run end-to-end on a real Docker host. The compression proxy (`@mochi-fish/trillion-context`), the ledger plugin and the bridge are installed from npm like the other plugins and pinned in `pkgs/pins.txt`. See its README (English summary at the end).

## Design records

See [`docs/adr/`](../adr/README.md). Known limitations are listed (in Chinese) in [`docs/zh/known-limitations.md`](../zh/known-limitations.md).

## Licence

MIT, see [LICENSE](../../LICENSE). This project uses [billion-context](https://github.com/ranxianglei/billion-context) and parts of [acp-kernel](https://github.com/ranxianglei/acp-kernel); see [THIRD-PARTY-NOTICES](../../THIRD-PARTY-NOTICES).
