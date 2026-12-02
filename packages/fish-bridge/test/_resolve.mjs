// 测试用的解析钩子：@mochi-fish/* 先照常解析（装了依赖就用装着的）；解析不到时到 FISH_DEPS_DIR（放着 config/、audience/ 这些包目录）
// 或仓库里的兄弟目录（packages/<名字>）找，按那个包 package.json 的 exports 认入口。只给测试用（node --import ./test/_resolve.mjs）。
import { register } from 'node:module'

register('./_resolve-hooks.mjs', import.meta.url)
