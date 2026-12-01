# 改动记录

## 0.2.6

- 配 `audience` 1.4.4：认 VRChat（种类 `vrc`、工具表的 `vrc` 一行）。插件这边的门、计数直接用 `audience` 的种类和表，没有另写；`byKind` 多一个 `vrc`。
- `dependencies` 钉 `@mochi-fish/audience@1.4.4`；`ledger-core`、`config` 照旧是 `0.2.0`。

## 0.2.5

和桥（`@mochi-fish/fish-bridge`）一起装时用同一份身份配置。

- **身份配置模式**：插件配置写了 `identityFile`，或者没写而环境变量 `FISH_IDENTITY_FILE` 有值，就用 `@mochi-fish/config` 读那份身份配置，证据账根用 `ledgerRootOf` 定（和桥同一个算法），并按线上算：`gate.json` 不在、读不出、根不在或算不出根，门都按 `enforce`，「门配过」成立、内生过滤照做。`@mochi-fish/config` 载不上、身份配置读不出也往严里错。
- 两样都没有时和 0.2.4 逐条一样：什么都不配 = 不写文件、门 `off`、不改工具结果。
- `apply` 收第二个参数（插件配置），只认 `identityFile` 这一个键。
- 门的状态多一项 `identity`（老样子时是 `null`）。
- 配 `audience` 1.4.3（图名表只收结构化附件）：桥在它发布的门对象上放了 `mediaOf` 时，归约时交给 `audience`，插件和桥的图名表一致；桥没放就只有内容块里的附件。
- `ledger-core` 认 `0.1.x` 和 `0.2.x`。
- `dependencies` 钉 `@mochi-fish/ledger-core@0.2.0`、`@mochi-fish/audience@1.4.3`、`@mochi-fish/config@0.2.0`（精确版本）。

## 0.2.4

能当 npm 包 `@mochi-fish/fish-ledger` 装（`dsh plugin --profile <名字> add @mochi-fish/fish-ledger`）。

- 包里带 DSH 的 bundle 清单：`package.json` 的 `dsh.bundle.patch` 指向 `cordis.patch.yml`，只插一行 `id: fish-ledger`，不写配置。`engines.dsh` 写 `>=0.2.2-rc.3 <0.3.0-0`。
- `dependencies` 钉 `@mochi-fish/ledger-core@0.1.1`、`@mochi-fish/audience@1.4.2`（精确版本）。
- 找这两个依赖多认一种：npm 装的包按 Node 的规则解析裸名。顺序是环境变量 → 本地插件旧布局 `../fish-ledger-core/` → 裸名 → 仓库 `packages/` 布局，前三种布局和两个环境变量照旧认。
- **行为改动**：内生过滤（`her_recall`、`her_diary`、`her_people`、`her_note` 的后置过滤）以前只要 `audience` 载上就做，不管账本根和 `gate.json`；现在只在门配过时做（根是部署那份，或者根下有 `gate.json`，任何档、坏的也算）。没有根、或者根是 `FISH_LEDGER_DIR` 给的但根下没有 `gate.json` 时，这四样的结果原样交回。这样陌生人装上、什么都没配时，不会把别的插件的工具结果换成「拿不到」的说明。部署那份（按路径挂、根是 `~/.dsh-fish-ledger`）的行为不变。
- 没配置时的行为写进了 README：不写任何文件、门按 `off`、不改工具结果。

## 0.2.3

- 单调撤回墓碑与内生 `readers <= currentAudience` 过滤，顶层 `readers/readers.jsonl` 读者索引。

## 0.2.2

- `url-public` 先解析再判（配 `audience` 1.4.0 起）：`web_fetch` 的网址是域名时先问 DNS（A、AAAA），解析出任何非公网地址都挡；桥在时借桥那一份解析。

## 0.2.1

- 判定时多给图库根 `memeDirs`（配 `audience` 1.3.0 起）。
