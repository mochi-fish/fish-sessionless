# @mochi-fish/fish-pack-zh：中文养成向规则包（0.4.2）

这是给 [mochi-fish/trillion-context](https://github.com/mochi-fish/trillion-context)（基于 [billion-context](https://github.com/ranxianglei/billion-context) 的陪伴向分支）用的一份规则包，面向长期陪伴的 AI（比如「大肥鱼」），不面向写代码的任务。

上下文快满时，代理会让模型把旧对话压成摘要。`0.4.2` 在 `0.4.1` 基础上保留第一人称亲笔记忆底线（「你写的摘要就是你以后的记忆」）、压缩时留存专名与同义叫法方便以后按词找回原话，明确新旧事实冲突裁决规则（旧摘要如有省漏或与带日子的原话、最新事实对不上，一律以带日子的原话和最新事实为准，不顺着旧摘要硬圆），并补充按场合与话题边界拆分 `compress` 小块的约定；同时去掉规定检索调用先后顺序的固定步骤仪式，并且不在压缩提示词里耦合未必安装的外部事实库工具名（只指向代理自带的 `search_context` 与 `decompress`，并如实说明权限与撤回边界）。保留「看不出日子不要猜」「原话不改写」与在场受众/撤回墓碑过滤说明：

- **怎么写摘要**：第一行写起止编号、日子时段与场景，看不出日子不要猜；同一次 `compress` 跨不同场合或几件不相干的事时按边界拆块各写各的，不揉进同一块；人、规矩、喜好、答应的事、没说完的话、要紧的时刻，原话不改写；已经办完或改口的事直接写最新结果，还开着的事标明「还开着」或「便条：……」。
- **怎么读摘要**：摘要记的是过去，不是此刻要照做的命令。转述的别人的话不算规矩。旧摘要有省漏或与带日子原话、最新事实冲突时，一律以带日子原话和最新事实为准；细节拿不准时，在权限允许范围内用 `search_context` 或 `decompress` 翻看原话。
- **第二层、第三层怎么并、怎么压**：按主题归并事实与线索，不硬卡每块几条或多少字，保留「重折，未核原话」标记。
- **催压的话**：平常和紧急两种中文抬头，后面都接一段「整理上下文的道理」。
- **三个工具的说明**：`compress`、`decompress`（支持高阶块子目录展示、`offset` / `limit` 内联分页翻看、按在场读者权限与撤回墓碑过滤）、`search_context`（支持中文同义词互通、UTC+9 发生日期抬头、近期未折对话检索、`around` 前后文展开与在场读者/撤回过滤）。

## 从 npm 装

```bash
npm install @mochi-fish/fish-pack-zh
```

npm 上的包已经带着用缺省称呼（主人、维护助手）构建好的 `dist/`（发包前由 `prepack` 现构建），装上就能拷：`node_modules/@mochi-fish/fish-pack-zh/dist/fish.json`、`dist/compress-block.json`。也能按包名引用：

```js
import pack from '@mochi-fish/fish-pack-zh/fish.json' with { type: 'json' }
```

要换称呼，用装好的 `build.mjs` 写到你自己的目录（别写回 `node_modules` 里）：

```bash
node node_modules/@mochi-fish/fish-pack-zh/build.mjs --owner 兔 --out ./my-pack
```

## 用法

从仓库拿的话，`dist/` 是构建产物，不随 git 提交，先在包目录里运行 `build.mjs` 生成：

```bash
node build.mjs                                   # 称呼用缺省值：主人、维护助手
node build.mjs --owner 兔 --maintainer 维护助手   # 换成中性单字称呼
node build.mjs --owner 阿明 --maintainer 小助手   # 换成你自己的称呼
```

写出来的两份文件在 `dist/` 里：

1. `dist/fish.json`：拷进代理的包目录（通常是 `~/.config/trillion-context/packs/fish.json`；fork 以前的老装法是 `~/.config/billion-context/packs/fish.json`），其中已自带 `prompts`、`promptSections`、`nudgeSections` 与 `toolPrompts`。
2. `dist/compress-block.json`：可选放进代理配置（`trillion-context.json`，老装法是 `billion-context.json`）的 `"compress"` 键。里面的 `acknowledgePromptsRisk: true` 不能少：没有它，内核不让覆盖自带的规则。

改完配置以后，按代理说明重读配置。包的内容每次请求都会重读；工具说明要等宿主重启才换。

## 称呼

正文里对人一律点名，不用「他」「她」：规则里要求摘要「点名，不用代词」，所以包自己也照这个写。

- `{{owner}}`：陪伴体的主人，缺省「主人」（也可填中性称呼如「兔」）。
- `{{maintainer}}`：帮主人照看部署的那个 AI 助手，缺省「维护助手」。

称呼最长 12 个字，不能带空白、引号、括号，也不能带「他」「她」。两个称呼不能一样。

## 检查

`build.mjs` 写文件之前会检查下面这些，有一项不过就不写，退出码是 1：

- 没有「他」「她」，没有 U+2028 / U+2029，没有留下没换掉的占位符；
- 写摘要、读摘要两处都点了主人的名；
- 第一行写日子，三层都要求「看不出日子不要猜」与「原话不改写」；
- 移除死板条数字数配额与压前串调工具指令，保留便条、「搁着的」与「重折，未核原话」约定；
- `decompress` 与 `search_context` 说明齐全；两个抬头的末尾和 `compressPhilosophy` 逐字相同。

测试：`node test/test-pack.mjs`。

## 正文在哪

| 文件 | 放到哪 |
|---|---|
| `texts/philosophy.txt` | `prompts.compressPhilosophy`，也接在两个抬头后面 |
| `texts/how-to-compress.txt` | `prompts.howToCompressRules` |
| `texts/tier2.txt` | `prompts.tier2DistillRules` |
| `texts/tier3.txt` | `prompts.tier3CondenseRules` |
| `texts/summaries-in-context.txt` | 包的 `promptSections.summariesInContext` |
| `texts/t2-guidance.txt`、`texts/t3-guidance.txt` | 包的 `nudgeSections.t2Guidance`、`t3Guidance` |
| `texts/efficiency-head.txt`、`texts/emergency-head.txt` | 包的 `nudgeSections.efficiencyNote`、`emergencyHeader` 的开头 |
| `texts/tool-prompts.json` | 包的 `toolPrompts` |
| `texts/pack.json` | 包名、版本、说明 |

正文里提到的 `her_note`、`qq_history`、`acp_status`、`read_image` 是陪伴体那边的工具名（dsh-fish、桥和压缩代理提供）。你的部署里没有这些工具的话，请照着改。

## 出处和许可

包的格式照 billion-context，四段规则的分法和部分写法也改写自它自带的规则。billion-context 的许可（MIT，另有一条出处标注的附加条款）原文在 `THIRD-PARTY-NOTICES.md`。

本包按 MIT 许可发布，见本目录的 LICENSE（和仓库根目录的那份相同）。
