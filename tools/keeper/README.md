# keeper：桌面版的维护工具

看现在跑的是哪个版本，给陪伴体的数据取备份、核对、还原，再送一份到另一台机器。它在 DSH 外面跑，DSH 开着也能备份，DSH 起不来也能还原。

要 Node 22.16 以上，没有别的依赖。送到另一台机器要用系统自带的 `ssh` 和 `tar`，对方要有 `sha256sum`。

```
node keeper.mjs status --config keeper.json           # 验收：跑的和清单一不一致，该写的在不在写，备份有没有停
node keeper.mjs lock --config keeper.json             # 把现在跑着的写成清单
node keeper.mjs backup --config keeper.json           # 取一份，核对，再按 keep 清理旧的
node keeper.mjs backup --send --config keeper.json    # 接着送到另一台机器
node keeper.mjs list --config keeper.json
node keeper.mjs verify --config keeper.json           # 默认查最新一份
node keeper.mjs restore --to <空目录> --config keeper.json
```

配置照 [keeper.example.json](keeper.example.json) 写。你自己的那份不要放进公开仓库。

- `sources`：每个来源一个名字和一个路径。`exclude` 和 `secrets` 是相对来源目录的通配符，`**` 跨目录。来源不在就算失败，除非写了 `optional`。
- `keep`：每天、每周、每月各留几份。最新的一份总会留着。
- `send`：送到哪台机器的哪个目录，对方留几份。`secrets` 里的文件不送。`sshOptions` 是额外的 ssh 选项，例如 `["IdentityAgent=none"]` 让它只用钥匙文件，不去问 1Password 这类代理。写在别的文件里的密钥它认不出来，要自己把那个文件列进 `secrets`。

## 看跑的是哪个版本

`recorder.mjs` 是一个很小的 DSH 插件，把实际加载的每个第三方插件的版本、路径、校验值和状态写进 `<DSH 目录>/keeper/running.json`。在 profile 的 `cordis.patch.yml` 里按路径加一条：

```yaml
- insert:
    - id: fish-keeper-recorder
      name: 'file:///D:/fish-keeper/keeper/recorder.mjs'
```

`fingerprint.mjs` 要和它放在同一个目录。有的插件会去读自己目录外的代码，把那些目录写进 `config.also`。

`status` 会说出：

- 被 DSH 跳过的、没跑起来的插件；
- 装着却停着的插件。DSH 遇到声明的版本范围不合的，会把那一条悄悄停用，不报错；
- 该一直在写、这次启动以后却没再写的文件，写在配置的 `beats` 里；
- 版本或内容和清单不同的插件，版本号没改、内容变了的也算；
- 加载以后文件又被改过的插件；
- 两天没有成功的备份，或最近一次备份失败。

清单的位置写在配置的 `lock`。确认一切正常后用 `lock` 生成，更新插件以后先跑 `status`，看过没问题再生成一次。有插件上次在跑、这次没跑时，`lock` 不写，确实不要了才加 `--force`。清单里每个插件的 `source` 留给你手写它从哪来，重新生成时会保留。写清单时就没跑起来的插件也会记下，原因没变的话，以后 `status` 只提一句，不当成新问题。

### 换版后自动验收

给记录插件加上 `check`，DSH 每次启动后会自己跑一遍 `status`（等到 `beats` 里最慢的那个该写过一次，再加一分钟），结果写进 `<DSH 目录>/keeper/check.json`；有问题就跑配置里 `notify` 那条命令，问题从标准输入给它，一行一条。Windows 可以用现成的 `notify.ps1`，在右下角弹一条通知。

```yaml
- insert:
    - id: fish-keeper-recorder
      name: 'file:///D:/fish-keeper/keeper/recorder.mjs'
      config:
        check:
          config: D:/fish-keeper/keeper.json
```

它看得出插件没加载、账没在写，看不出功能对不对。能不能开播、能不能收发消息，还要实际试。

## 备份

几件事：

- **数据库用 SQLite 的备份接口取。** 正在写的数据库也能取到完整的一份，取完再做一次完整性检查。
- **失败不留半份。** 快照先写到 `.partial-` 目录，全部成功才改名。清单 `manifest.json` 记着每个文件的 SHA-256。
- **还原只写到空目录。** 核对过以后，退出 DSH，再自己换过去。
- **每次的结果写在备份目录的 `status.json`。** `lastSuccess` 太久没变，就是备份停了。
- **备份目录里有原样的密钥和私人内容。** 把它设成只有自己能读。
