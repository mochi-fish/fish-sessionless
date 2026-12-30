import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto'
import zlib from 'node:zlib'
import {
  appendFileSync, closeSync, copyFileSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, rmSync, statSync,
  writeFileSync,
} from 'node:fs'
import { spawn } from 'node:child_process'
import { connect as netConnect } from 'node:net'
import { createSocket as dgramSocket } from 'node:dgram'
import { homedir, networkInterfaces } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import * as AUD from '@mochi-fish/audience'
import * as RELDATE from '@mochi-fish/reldate'
import * as FISH_CONFIG from '@mochi-fish/config'
import { createRequire } from 'node:module'

export const name = 'fish-bridge'
export const inject = ['tools']

