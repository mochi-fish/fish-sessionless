// 桥的拷贝放在系统临时目录里跑，从那里解析不到 @mochi-fish/*（config、audience、reldate、ledger-core）。
// ensureDeps() 注册一个解析钩子：照常解析不到时，到环境变量 FISH_DEPS_DIR（放着 config/、audience/ 这些包目录）
// 或仓库里的兄弟目录（packages/<名字>）找，按那个包 package.json 的 exports 认入口。和 test/_resolve.mjs 同一个认法；
// 两个都注册了也没关系（都是照常解析不到才接手）。只在本工具和面板预览里用，不进 npm 包。
import { register } from 'node:module'

let done = false
export const ensureDeps = () => {
  if (done) return
  done = true
  register('./deps-hooks.mjs', import.meta.url)
}

/** 在一个进程里试一下 @mochi-fish/config 解不解析得到（注册钩子以后）；解析不到回 null 和原因 */
export const loadConfigPkg = async () => {
  ensureDeps()
  try {
    return { mod: await import('@mochi-fish/config'), why: null }
  } catch (err) {
    return { mod: null, why: String(err?.message ?? err).split('\n')[0].slice(0, 200) }
  }
}
