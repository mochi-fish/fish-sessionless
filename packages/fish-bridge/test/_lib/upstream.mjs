// 用例要 import 上游包（dsh-fish、dsh-onebot-qq、nowledge……）的代码时，包在哪儿只从环境变量拿（test-bridge-suite.mjs 按 test/package.json 装好的给）。
// 不去家目录、DSH 的 profile 里找装着的那份：测试不碰真装的东西。没给就当场说清楚缺哪个。
export function need (name) {
  const v = process.env[name]
  if (typeof v !== 'string' || v === '') throw new Error(`这个用例要环境变量 ${name}（上游包的目录）：用 test/test-bridge-suite.mjs 跑，或者自己给`)
  return v
}
