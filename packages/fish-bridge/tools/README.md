# fish-bridge 的维护工具

升上游插件、换桥之前跑的两样检查。都只读输入、只跑拷贝，不碰装着的 DSH。

| 目录 / 文件 | 做什么 |
| --- | --- |
| `anchor-check.mjs` | 升 dsh-fish、dsh-onebot-qq、dsh-doubao-painter、dsh-meme、dsh-memewiki 之前，查桥逐字认的上游原文、按路径读的内部文件和导出名、包装的原型方法，在新版里还在不在 |
| `golden-request/` | 换桥之前，查请求期改写会不会改历史里旧消息的字（见 [`golden-request/README.md`](golden-request/README.md)） |
| `_lib/scratch.mjs` | 带记号的临时目录、只往里拷桥、不收装着的那份 |
| `_lib/deps.mjs` | 桥的拷贝在临时目录里解析不到 `@mochi-fish/*`：注册一个解析钩子，到 `FISH_DEPS_DIR` 或仓库的 `packages/` 下找（和 `test/_resolve.mjs` 同一个认法） |
| `test/` | 这两样的测试（`node --test "tools/test/test-*.mjs"`）；`test/fixtures/` 是测试用的小桥 |

## anchor-check

```bash
# 查装着的这一套
node tools/anchor-check.mjs dist/fish-bridge.mjs --profile <DSH 的 profile 目录>

# 新版本还没装：把 npm pack 解出来的 package/ 目录传进来，别的照 profile 找
node tools/anchor-check.mjs dist/fish-bridge.mjs --profile <profile 目录> --fish <解开的 dsh-fish/package>

# 更新锚点表时：找一段字在各个包的哪个文件里
node tools/anchor-check.mjs --find '一段字' --profile <profile 目录>
```

- `--profile` 给 DSH 的 profile 目录（里面有 `node_modules`），或者直接给那个 `node_modules`。没给 `--profile` 也没单独给的包不猜缺省位置：dsh-fish、dsh-onebot-qq 算「包不在」；可选的三个（dsh-doubao-painter、dsh-meme、dsh-memewiki）没给、或 profile 里没装，记「可选插件不在（不查）」，跳过（桥没有它们照常跑）。
- 只做静态检查：自带一个小的 JS 词法扫描，不 import、不执行任何插件代码。
- 报表是一张 Markdown 表，每行一个锚点：期望、实际、结论、这一份桥里在哪几行。`--json <文件>` 另存一份（不写进 profile、`~/.dsh`、`~/.dsh-fish`，已经在的不覆盖）。
- 退出码：0 全在（跳过的不算）；1 有「应该在却没找到」；2 要人看、表要更新、dsh-fish 或 dsh-onebot-qq 不在，或者参数错。

锚点表（`ANCHORS`、`FILES`、`METHODS`）也是 THIRD-PARTY-NOTICES 里「桥认哪些上游原文」的来源：表里每一行就是桥照着某个上游包写的一处。改桥时动了这些地方，表要跟着改；跑一遍，「表跟不上桥」「表里没有」两种结论就是在提醒这件事。`import` 这个文件只拿到表和词法扫描，不跑检查。

升级上游包时，装着的版本里如果带本地补丁（版本号后面有 `-local.N` 这类后缀），和上游原版比会有差别，这是预期的：锚点表照的是桥认的那一份。

## 不进 npm 包

`tools/` 是维护用的，`package.json` 的 `files` 里不放它（至少不放 `tools/test/`）。
