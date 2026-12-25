# keeper：桌面版的备份

给陪伴体的数据取快照、核对、还原，再送一份到另一台机器。它在 DSH 外面跑，DSH 开着也能备份，DSH 起不来也能还原。

要 Node 22.16 以上，没有别的依赖。送到另一台机器要用系统自带的 `ssh` 和 `tar`，对方要有 `sha256sum`。

```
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

几件事：

- **数据库用 SQLite 的备份接口取。** 正在写的数据库也能取到完整的一份，取完再做一次完整性检查。
- **失败不留半份。** 快照先写到 `.partial-` 目录，全部成功才改名。清单 `manifest.json` 记着每个文件的 SHA-256。
- **还原只写到空目录。** 核对过以后，退出 DSH，再自己换过去。
- **每次的结果写在备份目录的 `status.json`。** `lastSuccess` 太久没变，就是备份停了。
- **备份目录里有原样的密钥和私人内容。** 把它设成只有自己能读。
