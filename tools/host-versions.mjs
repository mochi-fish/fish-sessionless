// 记录器先取状态再算指纹，第一份写出来的记录里插件可能还在 pending。
export async function waitForVersions(until, read, { dsh, plugins }) {
  let detail = '没写出来'
  const ok = await until('版本记录', () => {
    const running = read()
    if (!running) return false
    const recorded = name => running.plugins.some(p => p.package === name && p.version === plugins[name].version && p.state === 'active' && p.sha256)
    const unrecorded = Object.keys(plugins).filter(n => !recorded(n))
    detail = `DSH ${running.dsh}${unrecorded.length ? '，没记对：' + unrecorded.join('、') : ''}`
    return running.dsh === dsh && !running.skipped.length && !unrecorded.length
  }, 20_000).catch(() => false)
  return { ok, detail }
}
