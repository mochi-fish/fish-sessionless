// @mochi-fish/fish-bridge 的入口：现在整份插件是 dist/fish-bridge.mjs（由 src/parts 按 src/manifest.json 拼成，见 scripts/build.mjs）。
// 以后把纯函数一块块拆成真模块时，在这里接回去；包的 exports 只有 .、./client、./package.json，别依赖内部路径。
export * from './dist/fish-bridge.mjs'
