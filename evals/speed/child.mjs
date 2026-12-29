// 一个区跑在自己的进程里：桥和插件启动时读环境变量、还会换掉全局的 fetch，混在一起会互相影响。由 run.mjs 起。
import { recorder } from './lib.mjs'

const { area, ...opts } = JSON.parse(process.argv[2])
const b = recorder(opts)
await (await import(`./cases/${area}.mjs`)).default(b, opts)
process.send(b.results, () => process.exit(0))
