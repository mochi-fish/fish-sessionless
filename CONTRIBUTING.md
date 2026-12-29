# 参与

欢迎 issue 和 PR。维护的人不多，回复可能慢。报问题时写上 DSH 版本、系统、装了哪几个插件，附上日志里相关的几行。

## 语言

issue、PR、提交说明用中文或英文都行。文档以 `docs/zh/` 的中文为正本；英文摘要 `docs/en/` 能顺手改就改，不改也行。

## 测试

- 新代码请带测试。测试不联网（CI 的测试那一步挂着出网挡板，挡下一次就红）、不碰真实的 DSH、QQ 或模型，外部服务一律用假的；只写测试自己建的临时目录，跑完删掉。
- 测试文件起名 `*.test.mjs`（`node:test` 写的）或 `test-*.mjs`（看退出码的脚本），不带参数能跑。CI 跑 `packages/*`、`tools`、`evals`、`recorder` 里这两种名字（`.js`、`.cjs` 也认），桥走它自己的 `test/run.mjs`；`deploy/` 的测试 CI 不跑，改了要在本机跑。

## 绝不提交真实数据

这个项目碰的都是私人聊天。不提交真实的聊天记录、会话日志、证据账、录制档案，哪怕一小段；不写真实的号、昵称、群名片；例子里用编的句子。扫描只认形状，认不出真句子和真名字，这些只能靠你自己。

不小心提交了真实数据，先别推；已经推了，按 [SECURITY.md](SECURITY.md) 私下告诉我们。

## 写字

- 短句，大白话。
- 公开文字里，主人用中性的叫法（「主人」/ owner），具体称呼走配置。陪伴体沿用上游的名字「大肥鱼」。

## CI 会查的

推送前在本地跑一遍：

- CI 会查：带用户名的路径、内网地址、不在假号表（`tools/privacy-scan/fake-ids.json`）的号、邮箱、密钥，以及非 UTF-8、CRLF、U+2028/2029、二进制和大文件。本地跑 `node tools/privacy-scan/scan.mjs .`。CI 另跑 gitleaks。
- CI 会查：相对链接和锚点。本地跑 `node tools/link-check.mjs .`。
- CI 会查：不带 BOM、`engines.node` 不低于 22、发包的表和字段。本地跑 `node --test tools/test/test-repo-invariants.mjs`。

## 许可

你提交的内容按本仓库的 MIT 许可发布（见 [LICENSE](LICENSE)）。
