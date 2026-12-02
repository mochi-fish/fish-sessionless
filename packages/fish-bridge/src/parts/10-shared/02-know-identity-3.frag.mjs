/** 本地时区的日期键 YYYY-MM-DD*/
const localDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const hhmm = (t) => new Date(t).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
/** 当天某个 HH:MM 的时间戳*/
const atToday = (now, clock) => {
  const [h, m] = clock.split(':').map(Number)
  const d = new Date(now)
  d.setHours(h, m, 0, 0)
  return d.getTime()
}
const randBetween = ([lo, hi]) => lo + Math.random() * (hi - lo)

/** 主人上一次在 QQ 上找她，换成一句人话*/
const describeLastSeen = (now, lastAt) => {
  if (lastAt === null) return (OWNER() + '还没在 QQ 上找过你')
  const hours = (now - lastAt) / 3600_000
  if (hours < 1) return `${OWNER()}上一次在 QQ 上找你是 ${Math.max(1, Math.round(hours * 60))} 分钟前（${hhmm(lastAt)}）`
  if (hours < 24) return `${OWNER()}上一次在 QQ 上找你是 ${Math.round(hours)} 小时前（${hhmm(lastAt)}）`
  return `${OWNER()}上一次在 QQ 上找你是 ${Math.round(hours / 24)} 天前`
}

