# 记性评测：旧话翻得准不准，和别人的比

问一句，看该翻到的那几句原话在不在前几条里。只量「翻」，不接模型，所以同一份代码每次跑出来的数都一样。

题有两种：一套自己编的中文题，随仓库带着；几套公开的题，要自己下。能比的有这个仓库的原话库、`dsh-fish`、`trillion-context`，还有别人写的 [MEMTLE](https://github.com/vivy-dsh/memtle-dsh)。

## 怎么跑

在仓库根上，Node.js 22.15 或更新：

```bash
node evals/memory-bench/run.mjs                      # 自编的中文题，量这个仓库的原话库，几秒
node evals/memory-bench/run.mjs --data ~/bench-data  # 加上 bench-data 里找得到的公开题
node evals/memory-bench/run.mjs --data ~/bench-data \
  --dsh-fish ../dsh-fish --trillion-context ../trillion-context    # 再加上别的引擎
```

| 参数 | 做什么 |
|---|---|
| `--data <目录>` | 公开题放在哪，见下面 |
| `--sets <名字,…>` | 只跑这几套题 |
| `--engines <名字,…>` | 只跑这几个引擎 |
| `--dsh-fish`、`--trillion-context`、`--memtle` `<目录>` | 那个仓库在哪。后两个要先在那边 `npm ci` |
| `--memtle-models <目录>` | MEMTLE 要的向量模型 `Xenova/all-MiniLM-L6-v2` 放在哪，怎么放见它的 README |
| `--half dev`、`--half held` | 只看一半，见下面「两半」 |
| `--every <N>` | 大约每 N 题挑一题，先看个大概。按题号散开挑，每次挑的一样 |
| `--smoke` | CI 跑的：中文题、原话库 |
| `--json`、`--compare`、`--write-baseline`、`--only` | 和 [speed](../speed/README.md) 一样 |

退出码：0 是过了，1 是比以前差或没过底线，2 是没跑成。一个引擎跑坏了别的照跑，跑完的照样给，退出码还是 2。

## 题

| 名字 | 是什么 | 从哪下，放成什么样 |
|---|---|---|
| `zh-state` | 自己编的中文题：同一件事改过几次口，见下面 | 不用下 |
| `locomo`、`locomo-session` | [LoCoMo](https://github.com/snap-research/locomo)：十段英文长聊天，1982 题。前一个一句存一条，后一个一整段聊天存一条 | `git clone` 到 `locomo/` |
| `beam-100k` | [BEAM](https://github.com/mohammadtavakoli78/BEAM)：二十段和助手的长聊天，355 题，看头 8 条 | `git clone` 到 `BEAM/` |
| `perltqa-zh` | [PerLTQA](https://github.com/Elvin-Yiming-Du/PerLTQA) 的中文部分：三十来个人物的生平和对话混成一个库，八千多题 | `git clone` 到 `perltqa/` |
| `longmemeval`、`longmemeval-turns` | [LongMemEval S](https://github.com/xiaowu0162/LongMemEval)：每题自带五十来段聊天，问在哪一段。前一个整段存，后一个一句一句存 | `longmemeval_s_cleaned.json` 直接放在目录里 |

公开题各有各的许可（LoCoMo 和 PerLTQA 都不许商用），仓库里不带，也别传进来。

几处和官方对齐的地方：

- LoCoMo 里发图的句子带上图里是什么，和官方拿去检索的一样；题里几种写法的出处编号都认，指到没有的句子上的会数出来。
- LongMemEval 按整段存时只放主人说的话，答案只在助手话里的题跳过，这两条照官方；按句存时两边的话都放，那些题也算。
- PerLTQA 的事件和对话用数据里写的日期。有四分之一没写清是哪天，和没有日期的生平、关系一起排在最前面。原题是一人一库，这里混成一个，更难，数不能和论文里的比。

`zh-state` 是固定种子生成的，十六段互不相干的群聊，每段三百来句，大半是不重样的闲聊。问六样：

| 列 | 问什么 | 怎么算 |
|---|---|---|
| 先后说过的都翻到几成 | 「小林先后搬去过哪些地方？」 | 该有的几句，头 5 条里占几成 |
| 最新的那句排第一 | 「小林现在住在哪里？」 | 最后一次说的排第一才算 |
| 旧说法没排在前面 | 同一题 | 最新的翻到了，而且前面没有同一件事的旧说法 |
| 不写「现在」也排第一 | 「小林住在哪里？」 | 同一批事，问的时候不写「现在」「目前」这类词 |
| 说不的那句排第一 | 「谁不吃香菜？」 | 说不吃的排第一才算；库里也有人说爱吃 |
| 没说过的没当成翻到 | 「小林的摩托车是什么牌子？」 | 没人说过。说没有，或者标明只对上一部分，才算。总是摆出几条、说不出「没有」的引擎这格空着 |

这套题是我们自己编的，量的是我们在意的事。拿它和别人比，只能说在这几种问法上谁好，不能说谁整体更强。「现在」那一列尤其偏向我们：原话库认得的正是「现在」「目前」「如今」「最近」这些词，所以另有一列不写它们的。

## 引擎

| 名字 | 是什么 |
|---|---|
| `ledger-core` | 这个仓库的原话库，`context_search` 用的就是它 |
| `dsh-fish` | `her_recall` |
| `trillion-cjk` | `trillion-context` 的 cjk 引擎，设置里 `compress.search.engine` 写成 `cjk` 才用它 |
| `trillion-substring` | `trillion-context` 不改设置时用的，原样找这几个字，所以整句问什么都找不到 |
| `trillion-hybrid` | `trillion-context` 内核里的另一种算法，`search_context` 不用它 |
| `memtle` | MEMTLE 的检索，词和向量一起搜 |
| `memtle-recall` | MEMTLE 整条走完。它自己定给几条，多半只给一条，拿不准时一条不给，所以「翻到几成」天生吃亏；一条最多收 750 个字，长的拆开存 |
| `minilm` | 只用 MEMTLE 那个小模型的向量，不看字面 |

## 看哪个数

别人写的「R@5」有三种算法，差得很多，比之前先看清是哪种：

- **有一条翻到就算**：头 5 条里有一条是答案就算对。
- **该有的翻到几成**：答案在三句里、翻到一句，算三分之一。
- **该有的全翻到**：三句全在才算对。

存的粒度也要一样。LoCoMo 按句存有六百来条里挑，按整段存只有二十来条里挑，后者的数天生高得多。

## 两半

每套题按先后隔一个分一个，分成两半。`dev` 调参时随便看；`held` 是留着的，改完了才看一眼。两半差得多，多半是调过头了。改排序时请只跑 `--half dev`。

## 没量的

- 模型拿到这几句以后答得对不对：[open-book-eval](../open-book-eval/README.md) 量这个。
- 谁能看见什么：[speed](../speed/README.md) 里的 `store.leak`、[plinth-eval](../plinth-eval/README.md) 量这个。
- `trillion-context` 真用的时候先把几句话并成一窗再搜，这里一条一窗，好和别家按同样的条算；真用时上下文更多一些。
- `dsh-fish` 的 `her_recall` 平时翻的是她记下的事，不是整段聊天；这里把每句话都当成一件事给它。

快慢也会打出来，只能同一台机器上比；要认真量快慢用 [speed](../speed/README.md)。
