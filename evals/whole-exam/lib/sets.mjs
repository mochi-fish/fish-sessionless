// 几种装法。加一种就在这里添一行，或者写成同样形状的 JSON，用 --set-file 递进来：
//   who      和谁说话：'plain' 是 DSH 的普通会话，'fish' 是她
//   plugins  装哪些：下面 FROM 里的短名，或者一个插件目录（写成 link:目录 就地链接，不打包）
//   fish     她的设置里改了哪几项，写进 ~/.dsh-fish/config.json
//   trillion 压缩代理的配置，写进它自己的 trillion-context.json
//   patch    另外写进 cordis.patch.yml 的条目
//   copy     开跑前要拷进家目录的东西：{ "家里的相对路径": "从哪儿拷" }
//   signs    怎么看出它真的在干活，写法照下面的 SIGNS。写了就每天查，查不到这种装法不出成绩
import { join, resolve } from 'node:path'

const PACKAGES = resolve(import.meta.dirname, '..', '..', '..', 'packages')
/** 短名 → 缺省从哪儿装，和 tools/combo-check.mjs 一样。--from 短名=目录、压缩包或 npm 包 可以换 */
export const FROM = {
  fish: '@ssamurias/dsh-fish@latest',
  trillion: '@mochi-fish/trillion-context@latest',
  live: '@mochi-fish/fish-live@latest',
  ...Object.fromEntries(['bridge', 'ledger', 'telegram', 'subagent', 'skills'].map((n) => [n, join(PACKAGES, 'fish-' + n)])),
}
const ALL = Object.keys(FROM)
// 别的插件带来的工具要主人点过头她才用得上。照 docs/zh/plugins.md 做的那一步：
// 设置 → 大肥鱼 → 插件 → 她能用的工具。新版是一颗开关，1.4.6 和更早的要手填名字，两样都写就都认
const HANDED = { tools: { fromPlugins: true, allow: ['compress', 'acp_status', 'search_context', 'decompress', 'context_search', 'im_send', 'subagent', 'skill'] } }

export const SETS = {
  bare: { title: '光 DSH，用它自己的压缩', who: 'plain', plugins: [] },
  fish: { title: '只装 dsh-fish', who: 'fish', plugins: ['fish'] },
  full: { title: '八个全装，照文档把工具交到她手上，别的都是缺省', who: 'fish', plugins: ALL, fish: HANDED },
  'full-cjk': { title: '和 full 一样，压缩那边的搜索换成 cjk', who: 'fish', plugins: ALL, fish: HANDED, trillion: { compress: { search: { engine: 'cjk' } } } },
  // 设置里能让她多记一点的都打开：每句都留原话（缺省三句留一句）、另存一份对话原文、压缩那边的搜索换成 cjk
  'full-tuned': {
    title: '和 full 一样，再打开三处设置：每句原话都记、对话原文档案、cjk 搜索', who: 'fish', plugins: ALL,
    fish: { ...HANDED, memory: { hearEvery: 1 }, archive: { enabled: true, provider: 'native', hearEveryAdjusted: true } },
    trillion: { compress: { search: { engine: 'cjk' } } },
    signs: { tools: ['her_archive'], file: ['.dsh-fish/archive/frames', '"id"'] },
  },
  'full-untouched': { title: '八个全装，装完什么都没点：她手上没有压缩和翻旧话的工具', who: 'fish', plugins: ALL },
}

/**
 * 光装上不算，要看得见它在干活。每天、每批题过完都查一遍：
 *   tools   她手上有没有这几样工具，少一样都不行
 *   handed  也是工具，但要主人交到她手上才有，没交的装法不查
 *   via     每次问模型，是不是都从压缩代理那边过来
 *   file    它自己的账里，这种行是不是又多了几行：[家里的相对路径，目录就看里面所有的 jsonl；行里的字]
 * live 和 telegram 没有账号，本来就闲着，只看插件在不在跑（那一条每个插件都查，不用写）。
 */
export const SIGNS = {
  fish: { tools: ['her_recall', 'her_dream', 'growth_commit'], file: ['.dsh-fish/events.jsonl', '"type":"heard"'] },
  trillion: { via: true, handed: ['compress', 'search_context', 'decompress'] },
  bridge: { handed: ['im_send'], file: ['.dsh-fish-ledger/bridge', '"kind":"request-manifest"'] },
  ledger: { file: ['.dsh-fish-ledger/plugin', '"kind":"utterance"'] },
  subagent: { handed: ['subagent'] },
  skills: { handed: ['skill'] },
}
