// host-check 要联网装 DSH，整套在 dsh-versions.yml 里跑。这里只查不联网也能查的：参数、版本对不上时的退出码、临时目录有没有收拾。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const cli = fileURLToPath(new URL('../host-check.mjs', import.meta.url))

test('没写版本就退 2', () => {
  const r = spawnSync(process.execPath, [cli], { encoding: 'utf8' })
  assert.equal(r.status, 2)
  assert.match(r.stdout, /--dsh/)
})

test('--host 里的版本不是要查的那个：退 1，写进报告，临时目录删掉', t => {
  const dir = mkdtempSync(join(tmpdir(), 'host-check-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const dsh = join(dir, 'node_modules', '@deepseek-ai', 'dsh')
  mkdirSync(dsh, { recursive: true })
  writeFileSync(join(dsh, 'package.json'), '{"version":"0.3.0-rc.4"}')
  const scratch = join(dir, 'tmp')
  mkdirSync(scratch)
  const report = join(dir, 'report.json')
  const r = spawnSync(process.execPath, [cli, '--dsh', '0.3.0-rc.5', '--host', dir, '--plugin', 'x.tgz', '--report', report],
    { encoding: 'utf8', env: { ...process.env, TMPDIR: scratch, TEMP: scratch, TMP: scratch } })
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stdout, /装到的 DSH 是 0\.3\.0-rc\.4，不是 0\.3\.0-rc\.5/)
  assert.equal(JSON.parse(readFileSync(report, 'utf8')).ok, false)
  assert.deepEqual(readdirSync(scratch), [])
})
