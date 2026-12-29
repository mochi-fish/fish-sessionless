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
| `--every <N>` | 每 N 题挑一题，先看个大概 |
| `--smoke` | CI 跑的：中文题、原话库 |
| `--json`、`--compare`、`--write-baseline`、`--only` | 和 [speed](../speed/README.md) 一样 |

退出码：0 是过了，1 是比以前差或没过底线，2 是没跑成。

## 题

| 名字 | 是什么 | 从哪下，放成什么样 |
|---|---|---|
| `zh-state` | 自己编的中文题：同一件事改过几次口，见下面 | 不用下 |
| `locomo`、`locomo-session` | [LoCoMo](https://github.com/snap-research/locomo)：十段英文长聊天，1982 题。前一个一句存一条，后一个一整段聊天存一条 | `git clone` 到 `locomo/` |
| `beam-100k` | [BEAM](https://github.com/mohammadtavakoli78/BEAM)：二十段和助手的长聊天，355 题，看头 8 条 | `git clone` 到 `BEAM/` |
| `perltqa-zh` | [PerLTQA](https://github.com/Elvin-Yiming-Du/PerLTQA) 的中文部分：三十来个人物的生平和对话混成一个库，八千多题 | `git clone` 到 `perltqa/` |
| `longmemeval`、`longmemeval-turns` | [LongMemEval S](https://github.com/xiaowu0162/LongMemEval)：每题自带五十来段聊天，问在哪一段。前一个整段存，后一个一句一句存 | `longmemeval_s_cleaned.json` 直接放在目录里 |

公开题各有各的许可（PerLTQA 不许商用），仓库里不带，也别传进来。

`zh-state` 是固定种子生成的，十六段互不相干的群聊，每段三百来句，大半是闲聊。问四样：

| 列 | 问什么 | 怎么算 |
|---|---|---|
| 先后说过的都翻到几成 | 「小林先后搬去过哪些地方？」 | 该有的几句，头 5 条里占几成 |
| 最新的那句排第一 | 「小林现在住在哪里？」 | 最后一次说的排第一才算 |
| 旧说法没排在前面 | 同一题 | 最新的翻到了，而且前面没有同一件事的旧说法 |
| 说不的那句排第一 | 「谁不吃香菜？」 | 说不吃的排第一才算；库里也有人说爱吃 |

这套题是我们自己编的，量的是我们在意的事。拿它和别人比，只能说在这几种问法上谁好，不能说谁整体更强。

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
