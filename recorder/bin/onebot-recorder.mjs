#!/usr/bin/env node
// npm 装的命令行入口：onebot-recorder [选项]，选项和直接跑 recorder.mjs 一样（见 README）。
// 单独一个文件：npm 的 bin 经链接或包装脚本起，recorder.mjs 底部按 argv[1] 认「是不是直接跑我」那一段认不出来。
import { main } from '../recorder.mjs'

main().catch((e) => { console.error(e); process.exit(1) })
