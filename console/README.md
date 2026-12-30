# 侧栏「大肥鱼」控制台

dsh-fish、fish-live、fish-skills、fish-telegram 的页面都在 DSH 侧栏的同一个入口里。装了哪几个，左边就有哪几块；只装一个，也是完整的一页。没有哪个插件是「主控」，谁都不依赖谁。

## 怎么做到的

DSH 一个插件只往网页里送一个脚本，插件之间又不能互相依赖。所以每个插件都带一份同样的外壳（[console.js](console.js)），各自登记同一个侧栏入口和同一个主页面，只是 `priority` 不同。DSH 只画数字最小的那个，它被停用、卸载了，下一个自己顶上，画面不变。

外壳越新，数字越小。几个插件带的版本不一样时，画出来的总是最新的那份。

各插件自己的那一块登记在 `globalThis[Symbol.for('mochi-fish.console')]` 这本册子里，谁在画都读得到。

## 改外壳

改 [console.js](console.js)，这是原件。各插件里的都是抄的，别直接改。

```bash
node tools/console-sync.mjs                                      # 抄进本仓库的 fish-skills、fish-telegram
node tools/console-sync.mjs ../fish-live/ui/client.js ../dsh-fish/lib/client/00-zconsole.js   # 连别的仓库一起
node ../dsh-fish/scripts/build-client.mjs                        # dsh-fish 的网页脚本是拼出来的，抄完要再拼一次
```

发出去以后再改，就把 `REV` 加一。改册子里已有的字段要小心：装着旧版插件的人，新外壳要读得懂旧插件登记的，旧外壳也要读得懂新插件登记的。只加不改最省事。

## 把一个插件接进来

在插件的网页脚本里放两行记号，跑一遍 `console-sync`，外壳就抄进来了：

```js
window.__ModuleLoader__.load({
  id: '@mochi-fish/my-plugin',
  factory: require => {
// ---- 控制台外壳，从 console/console.js 抄来，别在这里改 ----
// ---- 控制台外壳完 ----
    const React = require('react')
    const { join, feed, h, Group, Row, Switch } = fishConsole(React)

    const news = feed(() => fetch('/my-plugin/state').then(r => r.json()))
    const View = ({ page }) => h(Group, { title: '开关' }, h(Row, { title: '某个开关', note: '说清开了会怎样。' }, h(Switch, { label: '某个开关', on: false, onChange() {} })))

    return {
      inject: ['slots'],
      apply(ctx) {
        join(ctx, {
          id: 'my', pkg: '@mochi-fish/my-plugin', title: '我的', icon: 'plug', order: 50,
          pages: [{ id: 'main', title: '设置', lead: '一句话说清这一页管什么。' }],
          view: View, feed: news,
          sum: ({ data, error }) => ({ tone: error ? 'bad' : 'good', text: error || data?.text }),
        })
      },
    }
  },
})
```

本仓库的插件，把文件加进 [tools/console-sync.mjs](../tools/console-sync.mjs) 的 `HOSTS`，测试会看着抄的那份和原件一不一样。

### 登记什么

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `id`、`pkg`、`title` | 是 | 短名字（几个插件之间不能重）、包名、左列里显示的名字 |
| `pages` | 是 | `[{ id, title, heading, lead, wide, bare }]`。一页的话左列只有一行，几页的话点开再分。`heading` 不写就用 `title`，写成空的就不画标题；`wide` 放宽到 1080；`bare` 的那页自己画满整块 |
| `view` | 是 | React 组件，收 `page`（在哪一页）、`query`、`go(id, page, query)`。同一个插件换页时不重挂，记着的东西不丢 |
| `icon`、`order` | 否 | `console.js` 里 `ICONS` 的名字，或者 24 格里的一条线；小的排前面，现在是 10 大肥鱼、20 直播、30 技能、40 Telegram |
| `feed`、`every` | 否 | 用 `feed(读一次的函数)` 做。总览开着时每 5 秒读一次，只剩侧栏角标时 60 秒一次，窗口藏起来不读。读一次比较费的，用 `every` 写最快多久一次（毫秒） |
| `sum` | 否 | 收 `{ data, error }`，交回总览那张卡和角标要的东西，见下 |

`sum` 交回 `{ tone, text, todo, facts, acts }`：

- `tone`：`good`、`warn`、`bad`、`live`（正在播），不写是灰的。`text` 是一句现在怎样。
- `todo`：`[{ text, page }]`，等主人看一眼的事。个数会标在侧栏和左列上，所以只放真要人动手的，正在重连这种不算。
- `facts`：`[[名字, 数]]`，三样左右。
- `acts`：`[{ text, run, kind, icon }]`，总览上能直接点的按钮。`run` 抛出来的错会显示在卡片上。

### 画页面

尺寸、圆角、颜色照 DSH 自己的来，深色浅色跟着它走。先用现成的：`Group`、`Row`、`Button`、`Switch`、`Tag`、`Dot`、`Notice`、`Empty`、`Icon`。不够再自己写样式，类名加自己的前缀，颜色和圆角用控制台里定好的变量，别写死：

| 变量 | 用在 |
| --- | --- |
| `--ink`、`--soft`、`--dim` | 正文、次要的字、说明 |
| `--line`、`--edge`、`--stroke` | 行与行之间、按钮边、卡片边 |
| `--card`、`--base`、`--module`、`--hover`、`--press` | 卡片底、页面底、衬底、指着、按着 |
| `--fill`、`--fill-hover`、`--on-fill` | 主要按钮的底、指着时、上面的字 |
| `--blue`、`--good`、`--warn`、`--bad` | 角标和链接、好着、要留意、坏了 |
| `--r-sm`、`--r-md`、`--r-lg`、`--r-xl` | 8、10、14、16 的圆角 |

这些名字别的仓库也在用，改名、删掉之前先搜一遍。

控制台的宽度跟窗口不是一回事（侧栏能收起来，右边还能再开一栏），窄屏样式写 `@container mfc (max-width: 719px)`，别写 `@media`。DSH 把圆角画成方圆形，要正圆就加 `corner-shape: round`。

## 旧版 dsh-fish

1.4.6 和更早的 dsh-fish 不认识控制台，页面登记在 DSH 的「设置」里。只要装了上面别的任何一个，控制台会把它那一页也收进来（「设置」里的那份还在）。它升上来以后自己会接，这边就让开。
