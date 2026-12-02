/**
 * @mochi-fish/fish-bridge：DSH 插件。把 QQ（dsh-onebot-qq）、桌面打字和别的渠道来的话送进大肥鱼的那一个会话，
 * 认出是谁在说（主人 / 别人），按这一轮的受众管她的工具，改写请求里给她看的字，和 dsh-fish 配合。
 *
 * 配置：插件配置（cordis.patch.yml 里这一项的 config：identityFile、stateDir、fishHome）+ 身份配置
 * （@mochi-fish/config 的 schema 2；也认环境变量 FISH_IDENTITY_FILE）。没有配置时没有主人、可选功能全关。
 * 运行时开关文件在状态目录里（缺省 <DSH_HOME>/fish-bridge），每次现读、不用重启；身份配置改了要重启。
 * 文档：docs/zh/bridge/（按模块分页）；已知局限：docs/zh/known-limitations.md#桥。
 * 源码是 src/parts 下的片段，按 src/manifest.json 拼成 dist/fish-bridge.mjs：改片段，不改 dist。
 * 许可：MIT。逐字认的上游原文和出处见 THIRD-PARTY-NOTICES。
 */
