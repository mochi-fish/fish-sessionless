# 审批面板（`ui/client.js`）

教学模式（桥第 35 条）开着时，大肥鱼每次 `im_send` 都先进一个队列，主人在她会话顶上的「审批」标签里决定：放行（照她写的发）、写一句建议送给她（她自己选怎么发）、不发了。这个标签就是 `client.js`。

## 怎么挂上

面板和桥在同一个包里，不用另装：

- `package.json` 里有 `"dsh": { "client": { "platform": "web", "inject": [] } }` 和 `"exports": { "./client": "./ui/client.js" }`，DSH 的网页端照这个载入它。
- 包在 profile 的 `cordis.patch.yml` 里插的那一行（`name: '@mochi-fish/fish-bridge'`，见包的 README）同时管桥和面板：同一个带 `dsh.client` 的包只能被一行 insert 引用，所以不分两个包。
- `client.js` 不是 ESM，是自注册脚本：`window.__ModuleLoader__.load({ id: '@mochi-fish/fish-bridge', factory })`。**id 必须和 `package.json` 的 `name` 一样**，改包名要一起改。

要它真的出现，还要两样：

1. 身份配置（`@mochi-fish/config` 0.2.0 的 schema 2）里 `bridge.features.teach` 是 `true`，而且整份桥那边认（`bridgeView` 是 ok：主人的 qq 号正好一个、叫法合规矩）。关着或者不认时桥不挂接口，面板问不到桥，标签不出现。
2. 在面板里把「教学模式」打开（开关存在桥的状态目录里，`local-bridge.teach.json`）。功能开关决定「能不能开」，面板上的开关决定「现在开没开」。

## 标签什么时候出现

`conversation.view` 这个槽没有按会话隐藏的开关，所以面板往 `conversation.input.left` 塞一个看不见的探针，拿当前会话的 id 问桥 `GET /api/fish-bridge/teach/state?session=<id>`：

| 桥怎么答 | 标签 |
| --- | --- |
| `{ ok: true, mine: true }`（或者没说 `mine: false`） | 挂上 |
| `{ ok: true, mine: false }`：不是她的会话 | 不挂 |
| 404：桥没挂这个接口（功能关着、桥没装上） | 不挂 |
| 200 但不是桥的 JSON（宿主把没挂的路径交给了页面） | 不挂 |
| 401 / 403 / 503 / 连不上 | 挂上，标签里写是哪一种错，让主人看到为什么 |

问过的会话 10 分钟内不再问；挂着的标签每 30 秒在后台再确认一次，桥明确说「不是她的会话」才撤（免得把开着的标签打回「对话」、清掉没写完的建议）。

## 接口

都在 `/api/fish-bridge/teach` 下面，由桥挂（`webServer.register({ kind: 'prefix', auth: 'required', … })`）：

| 请求 | 回 |
| --- | --- |
| `GET /state[?session=<id>]` | `{ ok, on, now, mine, items, lastError, lastErrorAt, fullName, label }`；不带 `session` 时 `mine` 是 `null` |
| `POST /mode` `{ on: true \| false }` | `{ ok, on }` |
| `POST /act` `{ id, action, text? }` | `action` 是 `approve` / `suggest`（要 `text`）/ `drop` / `resend`；成了 200，这一条已经处理过之类 409 |

- 鉴权在宿主：DSH 认出来的 peer 的 `principal.kind` 是 `owner` 才放；宿主没交 peer 时桥自己用 `connection.admit` 再认一遍；都拿不到 = 503（失败即关）。断开的 401、不是主人的 403。
- 桥另外只认本机同源（`Host` 是 `127.0.0.1` / `localhost` / `[::1]`，`Origin` / `Referer` 要对得上），请求体只收 JSON、64 KB 封顶。
- 面板发请求只带同源 cookie（`credentials: 'same-origin'`）、`content-type: application/json`。
- 面板上称呼主人用 `/state` 的 `fullName`，没有就用叫法 `label`，都没有写「主人」。桥送给她的建议标的是同一个名字（「X觉得这样表达更好」），两边对得上。`fullName` 来自身份配置的 `bridge.ownerLabel.fullName`（要先写 `owner.displayName`），`label` 是桥现在给她看的叫法（写死的就是 `owner.displayName`）。

条目的状态：`pending` 等你审、`sending` 正在发、`sent` 放行了已发、`dropped` 没让发、`suggested` 建议还没送到她、`asked` 等她选、`picking` 她选了正在发、`done` 她选完了、`unsure` 不知道发出去没有、`expired` 她没选过期了。她选的（`pick`）：`owner` 发了主人的那句、`rewrite` 她重写了一句、`mine` 还是发她原来那句、`none` 没发。

## 停用

先在面板里把教学模式关掉，再把身份配置里的 `bridge.features.teach` 改成 `false`、重启 DSH。面板打不开时：停 DSH，把状态目录里 `local-bridge.teach.json` 的 `"on"` 改成 `false`。

## 离线预览

`test/ui-harness/`（不进 npm 包）：起一份桥的拷贝（假 onebot、假会话、编的身份配置），把接口接到桥自己挂的路由上，页面用假的 `__ModuleLoader__` 和 slots 渲染这个面板。编的身份配置照 `@mochi-fish/config` 0.2.0 写（主人叫「兔」、全名「兔兔」，功能只开 `teach`），起桥前先核一遍，桥那边不认就退 2 并说是哪一处。桥 import 的 `@mochi-fish/*` 从仓库的 `packages/` 找，别处跑设 `FISH_DEPS_DIR`。

```bash
node test/ui-harness/server.mjs --bridge dist/fish-bridge.mjs     # 然后浏览器开它打印的地址
node --test test/ui-harness/test-ui-harness.mjs                   # 不开浏览器的测试
```

预览页的 React 从 cdnjs 拿，只有在浏览器里打开时才用到。
