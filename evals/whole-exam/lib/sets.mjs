// 几种装法。加一种就在这里添一行，或者写成同样形状的 JSON，用 --set-file 递进来：
//   who      和谁说话：'plain' 是 DSH 的普通会话，'fish' 是她
//   plugins  装哪些：下面 FROM 里的短名，或者一个插件目录（写成 link:目录 就地链接，不打包）
//   fish     她的设置里改了哪几项，写进 ~/.dsh-fish/config.json
//   trillion 压缩代理的配置，写进它自己的 trillion-context.json
//   patch    另外写进 cordis.patch.yml 的条目
//   copy     开跑前要拷进家目录的东西：{ "家里的相对路径": "从哪儿拷" }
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
  'full-untouched': { title: '八个全装，装完什么都没点：她手上没有压缩和翻旧话的工具', who: 'fish', plugins: ALL },
}
