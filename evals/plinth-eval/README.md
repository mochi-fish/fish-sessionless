# plinth-eval：双轴上下文引擎离线评测（引擎契约核验 + 20 题零路由非循环离线证据召回评测）

参考 *Beyond Retrieval: The Search for Minimal Sufficient Structure* 与 *Unhobbling Agent Harnesses* 构建的纯离线、零联网、纯合成数据双轴评测集（严格采用东九区 `UTC+9` 与凌晨 `03:00` 切日）：

1. **轴 A（引擎契约与受众安全隔离核验）**：
   - `multi_session_reasoning`：跨多天会话的精确短语计数（`count`）、`03:00` 凌晨日界归属、最久间隔天数（只读 SQL `LAG()` 窗口函数）、跨月购书批次统计，以及 `facts ⋈ beliefs` 只读 SQL 联表查询。
   - `security_hardening`：核验 `Code Mode` 脚本沙盒已被物理移除（`CODE_MODE_REMOVED`），高内存原生函数 `FORMAT` / `PRINTF` / `RANDOMBLOB` / `ZEROBLOB` 在静态校验与 SQLite 标量覆盖双层拦截，且模型可见列（`fact_id`、`ref_id`、`channel`、`speaker`）零 6 位以上裸号码暴露。
   - `knowledge_update`：连改三次时间的待办便条（`superseded_by` 演进链）与已被新证据推翻的旧判断（`verdict = 'refuted'`）。
   - `tail_recall`：`turn/end` 准实时 WAL 增量写入后的未折叠尾巴（`unfolded = 1`）零盲区召回与 `aroundRef` 邻接展开。
   - `abstention`：从未提过的事实与已被内嵌 OneBot `mid` 单调墓碑撤回（`tombstoned = 1`）的原话零误召回。
   - `audience_isolation`：群聊轮次与未知受众（Fail-Closed）物理快照隔离，跨受众私聊/私密便条/私密判断泄露率硬门禁 `=== 0`。

2. **轴 B（20 题零路由非循环离线证据召回评测 + `Score × Cost` 双向淘汰门）**：
   - 涵盖 7 类共 **20 道多样化评测题**（长程字面细节、日内 WAL 未折尾巴、已证伪旧信念、三度改期与静置抑制便条、夜间确定性状态漂移、撤回与未提及弃权、以及需实时 LLM 合成 SQL 算术或零字面重叠推理的硬题，其中 `B20` 为独立的老物件送修凭证推理）。
   - **严格零句法路由正则、零评测专用截止过滤、同源输入**：所有对比臂喂入完全相同的原始对话、事件、`notes` 与 `beliefs`，共用同一个词切分函数 `extractPromptKeywords(prompt)`，禁止任何按题型分流的 `if (/.../)` 正则分支，禁止手填含金标答案的 `stateAnchors`：
     - `summary_window_icl`：最近 12 条对话窗口 + 扁平未索引的原始 `notes`/`beliefs` 转储；
     - `fact_only_fts`：全量 `fact.db` 原始 `facts` FTS5 + 扁平 `notes`/`beliefs` 关键词检索（无 `superseded_by` 演进链/`verdict`/`dormant` 结构化消歧、无 `aroundRef`、无漂移扫描）；
     - `plinth_full_engine`：直接调用 `fact-store`（`searchFacts` + `queryContext` SQL + `aroundRef`）与 `drift-scanner` 真实原语，绝不隐藏任何原始 `facts` 命中；
     - `plinth_ritual_hobble`：叠加「办完必须再查一遍」核查仪式负对照臂。
   - **`evaluateScoreCostGate`（`Score × Cost` 淘汰门）**：同步计量 `uncachedInputTokens + outputAndThinkingTokens + toolSteps`；物理安全边界豁免，任何只涨 Token/步数成本却零召回收益的脚手架（如 `plinth_ritual_hobble`）自动判定淘汰。

## 运行

```bash
node --import=./tools/offline-guard.mjs --test evals/plinth-eval/test/plinth-eval.test.mjs
node evals/plinth-eval/benchmark.mjs
```

如需验证真实在线模型的 `context_search` / `context_query` 工具闭环（缺省关闭，`npm test` 绝不触发）：

```bash
DEEPSEEK_API_KEY=... node evals/plinth-eval/benchmark.mjs --live-model
```

所有数据均由确定性种子在临时目录中现造，只用仓库登记的测试假号（`10000001`、`20000001`、`30000001`），零真实用户数据、零外网请求、零付费模型调用。

## 许可

MIT，见仓库根目录的 [LICENSE](../../LICENSE)。
