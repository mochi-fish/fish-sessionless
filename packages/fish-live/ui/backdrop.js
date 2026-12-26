// 舞台背景：夜里靠窗的小屋，窗外是海。大肥鱼自己挑的（2026-12-27）：
// 深蓝为主，窗台一盏暖黄小灯；会动的只有三样——天花板上的水光、小缸里的气泡、远处偶尔移过去的一点光（海面月光跟着轻轻闪）。
// 不要亮白、霓虹粉紫、密密麻麻一直在动的东西；背景里不放任何人的脸，缸里也没有鱼。
// 玩游戏时压成很深的蓝，只有边角留一点水纹，不加花边。
//
// 不会动的只画一次，会动的各自一小块画布，慢慢刷，给游戏和推流让出显卡。

const [W, H] = [1920, 1080]
const GLASS = { x: 372, y: 226, w: 920, h: 536 } // 窗洞
const SEA = 516 // 海平线
const MOON = { x: 842, y: 330 }
const LAMP = { x: 566, y: 672 } // 灯罩正中
const TANK = { x: 838, y: 650, w: 206, h: 136, top: 668 } // top 是水面

/** 每次画得都一样的随机数 */
function dice(seed) {
  return () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }
}
function sheet(w = W, h = H) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  return canvas.getContext('2d')
}
function shade(c, kind, at, stops) {
  const g = kind === 'line' ? c.createLinearGradient(...at) : c.createRadialGradient(...at)
  for (const [k, color] of stops) g.addColorStop(k, color)
  return g
}
const spot = (c, x, y, r, stops) => shade(c, 'round', [x, y, 0, x, y, r], stops)
function box(c, fill, x, y, w, h, r = 0) {
  c.fillStyle = fill
  c.beginPath()
  c.roundRect(x, y, w, h, r)
  c.fill()
}
function shape(c, fill, points) {
  c.fillStyle = fill
  c.beginPath()
  points.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y))
  c.fill()
}
/** 一层细颗粒：深色渐变压成视频会一条一条的，靠它打散 */
function grain(c, w, h, strength) {
  const tile = sheet(256, 256)
  const data = tile.createImageData(256, 256)
  const roll = dice(5)
  for (let i = 0; i < data.data.length; i += 4) { data.data.fill(roll() * 255, i, i + 3); data.data[i + 3] = 255 }
  tile.putImageData(data, 0, 0)
  c.save()
  c.globalAlpha = strength
  c.globalCompositeOperation = 'overlay'
  c.fillStyle = c.createPattern(tile.canvas, 'repeat')
  c.fillRect(0, 0, w, h)
  c.restore()
}

// ---- 窗外 ----
function paintOutside() {
  const c = sheet()
  const roll = dice(11)
  const { x, y, w, h } = GLASS
  c.fillStyle = shade(c, 'line', [0, y, 0, SEA], [[0, '#081321'], [0.55, '#0e2136'], [1, '#1b3a50']])
  c.fillRect(x, y, w, SEA - y)
  for (let i = 0; i < 34; i++) {
    c.fillStyle = `rgba(190,210,225,${0.12 + roll() * 0.35})`
    c.beginPath()
    c.arc(x + roll() * w, y + roll() * 190, 0.6 + roll() * 0.8, 0, 7)
    c.fill()
  }
  c.fillStyle = spot(c, MOON.x, MOON.y, 330, [[0, 'rgba(150,180,195,.34)'], [0.2, 'rgba(110,148,170,.17)'], [1, 'rgba(60,100,130,0)']])
  c.fillRect(x, y, w, h)
  c.fillStyle = spot(c, MOON.x - 6, MOON.y - 5, 30, [[0, '#ece3c8'], [0.8, '#d9d2ba'], [1, '#bdbda9']])
  c.beginPath(); c.arc(MOON.x, MOON.y, 25, 0, 7); c.fill()
  c.save()
  c.beginPath(); c.arc(MOON.x, MOON.y, 25, 0, 7); c.clip()
  c.filter = 'blur(3px)'
  c.fillStyle = 'rgba(112,122,124,.30)'
  for (const [dx, dy, rx, ry, turn] of [[-7, -6, 9, 6, 0.5], [3, -12, 6, 4, 0], [8, 3, 6, 9, 0.4], [-11, 7, 5, 4, 0.2]]) { c.beginPath(); c.ellipse(MOON.x + dx, MOON.y + dy, rx, ry, turn, 0, 7); c.fill() }
  c.restore()
  // 几条薄云，横着压在月亮下面
  c.filter = 'blur(9px)'
  for (let i = 0; i < 16; i++) {
    const cy = 340 + roll() * 150
    c.fillStyle = i % 3 ? 'rgba(9,22,37,.5)' : 'rgba(92,126,146,.16)'
    c.beginPath()
    c.ellipse(x + roll() * w, cy, 90 + roll() * 210, 4 + roll() * 9, 0, 0, 7)
    c.fill()
  }
  c.filter = 'none'
  c.fillStyle = shade(c, 'line', [0, SEA, 0, y + h], [[0, '#16354a'], [0.12, '#0f283c'], [1, '#071320']])
  c.fillRect(x, SEA, w, y + h - SEA)
  // 海浪：越近越长、越疏
  for (let i = 0; i < 260; i++) {
    const k = roll() ** 1.7
    const wy = SEA + 3 + k * 240
    const long = 14 + k * 120 * (0.5 + roll())
    c.fillStyle = roll() < 0.5 ? `rgba(3,10,20,${0.12 + k * 0.2})` : `rgba(86,128,150,${0.05 + 0.07 * roll()})`
    c.beginPath()
    c.ellipse(x + roll() * w, wy, long, 0.7 + k * 2.4, 0, 0, 7)
    c.fill()
  }
  // 右边一道黑黑的岬角
  c.fillStyle = '#091827'
  c.beginPath()
  c.moveTo(1010, SEA + 2)
  c.bezierCurveTo(1090, SEA - 6, 1120, SEA - 26, 1190, SEA - 30)
  c.bezierCurveTo(1240, SEA - 34, 1260, SEA - 52, 1300, SEA - 54)
  c.lineTo(1300, SEA + 5)
  c.fill()
  c.fillStyle = shade(c, 'line', [0, SEA - 10, 0, SEA + 14], [[0, 'rgba(120,160,178,0)'], [0.45, 'rgba(120,160,178,.17)'], [1, 'rgba(120,160,178,0)']])
  c.fillRect(x, SEA - 10, w, 24)
  return c.canvas
}

// ---- 屋里：先画东西本来的颜色，再整个乘上光 ----
function boards(c, roll, x0, x1, y0, y1, wide, base) {
  for (let x = x0; x < x1; x += wide) {
    const tone = 0.92 + roll() * 0.14
    const [r, g, b] = base.map(v => v * tone)
    box(c, `rgb(${r},${g},${b})`, x, y0, wide + 1, y1 - y0)
    for (let i = 0; i < 7; i++) {
      c.strokeStyle = `rgba(20,30,40,${0.03 + roll() * 0.07})`
      c.lineWidth = 0.6 + roll() * 1.4
      const gx = x + 5 + roll() * (wide - 10)
      c.beginPath(); c.moveTo(gx, y0); c.bezierCurveTo(gx + roll() * 8 - 4, y0 + (y1 - y0) / 3, gx + roll() * 8 - 4, y0 + (y1 - y0) / 1.5, gx + roll() * 6 - 3, y1); c.stroke()
    }
    box(c, 'rgba(8,14,22,.62)', x - 1, y0, 2.4, y1 - y0)
    box(c, 'rgba(255,255,255,.07)', x + 1.6, y0, 1.4, y1 - y0)
  }
}
function curtain(c, roll, left, right, side) {
  // 上面收着，中间用带子拢住，下面散开；side 是朝窗的那边
  const [top, tie, foot] = [176, 610, 856]
  const width = right - left
  const pinch = 0.56
  const at = (k, y) => {
    const t = y < tie ? ((y - top) / (tie - top)) ** 2.2 * pinch : pinch * Math.max(0, 1 - (y - tie) / (foot - tie) * 0.85) ** 0.8
    return side > 0 ? left + k * width * (1 - t) : right - (1 - k) * width * (1 - t)
  }
  const folds = 11
  for (let i = 0; i < folds; i++) {
    const [a, b] = [i / folds, (i + 1) / folds]
    const lit = 0.62 + 0.38 * Math.sin(i * 2.1 + 0.6) ** 2
    const edge = []
    for (let y = top; y <= foot; y += 12) edge.push([at(a, y), y])
    for (let y = foot; y >= top; y -= 12) edge.push([at(b, y) + 1, y])
    const [x0, x1] = [at(a, 400), at(b, 400)]
    shape(c, shade(c, 'line', [x0, 0, x1, 0], [[0, `rgb(${92 * lit},${104 * lit},${122 * lit})`], [0.45, `rgb(${158 * lit},${168 * lit},${184 * lit})`], [1, `rgb(${72 * lit},${82 * lit},${100 * lit})`]]), edge)
  }
  const [from, to] = [at(0, tie) - 4, at(1, tie) + 4]
  const dip = side > 0 ? [0, 16] : [16, 0]
  c.lineCap = 'round'
  for (const [color, wide, down] of [['rgba(10,14,22,.35)', 15, 5], ['#9c8c74', 13, 0], ['rgba(255,240,214,.22)', 2, -4]]) {
    c.strokeStyle = color; c.lineWidth = wide
    c.beginPath(); c.moveTo(from, tie - dip[0] + down); c.quadraticCurveTo((from + to) / 2, tie + 12 + down, to, tie - dip[1] + down); c.stroke()
  }
}
function paintRoom() {
  const c = sheet()
  const roll = dice(23)
  const { x, y, w, h } = GLASS
  // 墙：刷过漆的木板
  boards(c, roll, 0, W, 168, H, 96, [138, 140, 142])
  // 天花板：朝窗那面收拢的木板，和一根横梁
  c.save()
  c.beginPath(); c.rect(0, 0, W, 150); c.clip()
  box(c, '#8c8e90', 0, 0, W, 150)
  for (let i = -16; i <= 16; i++) {
    const [far, near] = [960 + i * 92, 960 + i * 92 * 1.45]
    c.strokeStyle = 'rgba(12,20,30,.55)'
    c.lineWidth = 2.6
    c.beginPath(); c.moveTo(far, 150); c.lineTo(near, 0); c.stroke()
    shape(c, `rgba(${roll() < 0.5 ? '10,18,28' : '190,205,215'},${roll() * 0.08})`, [[far, 150], [far + 92, 150], [near + 92 * 1.45, 0], [near, 0]])
  }
  c.restore()
  box(c, '#77787a', 0, 146, W, 30)
  box(c, 'rgba(255,255,255,.14)', 0, 146, W, 2)
  box(c, 'rgba(6,12,20,.5)', 0, 173, W, 9)
  // 下半截护墙板
  boards(c, roll, 0, W, 842, H, 128, [112, 112, 114])
  box(c, '#8d8e90', 0, 834, W, 16)
  box(c, 'rgba(6,12,20,.5)', 0, 850, W, 6)
  // 窗框：外框、窗棂
  const f = 34
  box(c, 'rgba(5,10,18,.4)', x - f - 8, y - f - 4, w + f * 2 + 16, h + f + 60, 4)
  box(c, '#aeb0b0', x - f, y - f, w + f * 2, h + f, 3)
  box(c, 'rgba(255,255,255,.2)', x - f, y - f, w + f * 2, 2)
  box(c, 'rgba(10,18,28,.42)', x - 8, y - 8, w + 16, h + 8, 2)
  c.save()
  c.globalCompositeOperation = 'destination-out'
  box(c, '#000', x, y, w, h)
  c.restore()
  const bars = [x + w / 3, x + w * 2 / 3]
  for (const bx of bars) { box(c, '#a5a7a7', bx - 9, y, 18, h); box(c, 'rgba(8,14,24,.45)', bx + 5, y, 4, h); box(c, 'rgba(255,255,255,.14)', bx - 9, y, 2, h) }
  box(c, '#a5a7a7', x, y + 154, w, 14); box(c, 'rgba(8,14,24,.45)', x, y + 164, w, 4)
  // 窗帘杆和两幅窗帘
  box(c, '#4d4a48', 214, 186, 1236, 9, 5)
  for (const kx of [214, 1450]) { c.fillStyle = '#5a5653'; c.beginPath(); c.arc(kx, 190, 11, 0, 7); c.fill() }
  curtain(c, roll, 226, 452, 1)
  curtain(c, roll, 1212, 1438, -1)
  // 右边墙上一块搁板，几本书、一个瓶子
  box(c, 'rgba(5,10,18,.35)', 1522, 446, 304, 26, 3)
  box(c, '#6f6660', 1514, 430, 304, 15, 2)
  let bx = 1536
  for (const [bw, bh, color] of [[22, 96, '#5b6f80'], [17, 84, '#7d6a58'], [26, 104, '#46596c'], [15, 90, '#8a8172'], [20, 78, '#546a72'], [24, 98, '#61566a']]) {
    box(c, color, bx, 430 - bh, bw, bh, 2); box(c, 'rgba(0,0,0,.25)', bx + bw - 4, 430 - bh, 4, bh); box(c, 'rgba(230,220,190,.25)', bx + 3, 430 - bh + 14, bw - 8, 2)
    bx += bw + 1
  }
  c.save(); c.translate(bx + 6, 430); c.rotate(-0.2); box(c, '#66788a', 0, -88, 18, 88, 2); c.restore()
  shape(c, '#6c8088', [[1734, 430], [1728, 392], [1738, 374], [1738, 356], [1754, 356], [1754, 374], [1764, 392], [1758, 430]])
  c.strokeStyle = '#6d7a68'; c.lineWidth = 2.4
  for (const [dx, dy] of [[-22, -52], [-4, -70], [18, -56]]) { c.beginPath(); c.moveTo(1746, 358); c.quadraticCurveTo(1746 + dx * 0.2, 358 + dy * 0.6, 1746 + dx, 358 + dy); c.stroke(); for (const k of [0.55, 0.78, 1]) { c.fillStyle = '#71806c'; c.beginPath(); c.ellipse(1746 + dx * k * k, 358 + dy * k, 9, 4, dx < 0 ? 0.7 : -0.7, 0, 7); c.fill() } }
  // 窗台
  box(c, 'rgba(5,10,18,.62)', x - 70, 822, w + 140, 30, 4)
  shape(c, shade(c, 'line', [0, 760, 0, 806], [[0, '#a09a90'], [1, '#c6bfb2']]), [[x - 40, 762], [x + w + 40, 762], [x + w + 64, 806], [x - 64, 806]])
  box(c, '#938c82', x - 64, 805, w + 128, 22, 3)
  box(c, 'rgba(255,255,255,.22)', x - 64, 804, w + 128, 2)
  for (let i = 0; i < 9; i++) { c.strokeStyle = `rgba(30,42,54,${0.08 + roll() * 0.1})`; c.lineWidth = 1; const gy = 768 + i * 4; c.beginPath(); c.moveTo(x - 46, gy); c.bezierCurveTo(x + 250, gy + roll() * 5 - 2, x + 640, gy + roll() * 5 - 2, x + w + 50, gy); c.stroke() }
  // 窗台上：两本摊着的书、一只贝壳
  const under = (cx, wide) => { c.save(); c.filter = 'blur(5px)'; c.fillStyle = 'rgba(4,9,16,.55)'; c.beginPath(); c.ellipse(cx, 795, wide, 7, 0, 0, 7); c.fill(); c.restore() }
  under(700, 70); under(1130, 30); under(LAMP.x, 56); under(TANK.x + TANK.w / 2, TANK.w * 0.56)
  box(c, '#7b5a4b', 640, 779, 122, 15, 2); box(c, '#cfc6b0', 644, 782, 118, 9); box(c, '#45607a', 650, 764, 104, 15, 2); box(c, '#cfc6b0', 654, 767, 100, 9)
  c.fillStyle = '#c9b8a0'
  c.beginPath(); c.moveTo(1104, 794); c.bezierCurveTo(1100, 768, 1128, 754, 1146, 768); c.bezierCurveTo(1160, 780, 1156, 792, 1148, 794); c.fill()
  c.strokeStyle = 'rgba(90,70,56,.55)'; c.lineWidth = 1.6
  for (const k of [0, 1, 2, 3, 4]) { c.beginPath(); c.moveTo(1108 + k * 2, 793); c.quadraticCurveTo(1112 + k * 7, 772 - k, 1124 + k * 6, 764 + k * 2.4); c.stroke() }

  // 光：四周一层蓝的底子，窗子透进来一点月光，灯是暖的
  const light = sheet()
  light.fillStyle = shade(light, 'line', [0, 0, 0, H], [[0, '#2c4a66'], [0.45, '#28435d'], [1, '#15273b']])
  light.fillRect(0, 0, W, H)
  light.globalCompositeOperation = 'lighter'
  const glow = (gx, gy, r, stops, sx = 1, sy = 1) => { light.save(); light.translate(gx, gy); light.scale(sx, sy); light.fillStyle = spot(light, 0, 0, r, stops); light.fillRect(-r, -r, r * 2, r * 2); light.restore() }
  glow(MOON.x, 790, 520, [[0, 'rgba(84,118,142,.55)'], [1, 'rgba(60,90,120,0)']], 1.2, 0.16)
  glow(LAMP.x, LAMP.y + 24, 860, [[0, 'rgba(240,150,78,.9)'], [0.12, 'rgba(232,142,72,.8)'], [0.32, 'rgba(190,108,56,.52)'], [0.62, 'rgba(110,60,34,.22)'], [1, 'rgba(40,24,18,0)']])
  glow(LAMP.x, 800, 340, [[0, 'rgba(200,104,40,.42)'], [1, 'rgba(120,70,30,0)']], 1.5, 0.24)
  glow(LAMP.x + 40, 60, 620, [[0, 'rgba(150,92,50,.3)'], [1, 'rgba(80,50,30,0)']], 1.3, 0.4)
  glow(TANK.x + TANK.w / 2, 740, 240, [[0, 'rgba(70,140,140,.4)'], [1, 'rgba(30,80,90,0)']], 1.3, 0.8)
  light.globalCompositeOperation = 'multiply'
  light.fillStyle = spot(light, 800, 560, 1250, [[0, '#fff'], [0.55, '#e6eaee'], [1, '#6d7884']])
  light.fillRect(0, 0, W, H)
  const mask = sheet()
  mask.drawImage(c.canvas, 0, 0)
  c.globalCompositeOperation = 'multiply'
  c.drawImage(light.canvas, 0, 0)
  c.globalCompositeOperation = 'destination-in'
  c.drawImage(mask.canvas, 0, 0)
  c.globalCompositeOperation = 'source-over'

  paintGlass(c)
  paintLamp(c)
  paintTank(c)
  grain(c, W, H, 0.035)
  return c.canvas
}

/** 玻璃：四角一点水汽、几道流下来的水痕，映着灯 */
function paintGlass(c) {
  const roll = dice(31)
  const { x, y, w, h } = GLASS
  const pane = sheet()
  const third = w / 3
  for (let i = 0; i < 3; i++) {
    const px = x + i * third
    // 下边和角上起雾
    pane.fillStyle = shade(pane, 'line', [0, y + h - 150, 0, y + h], [[0, 'rgba(142,172,186,0)'], [0.6, 'rgba(142,172,186,.10)'], [1, 'rgba(150,180,192,.26)']])
    pane.fillRect(px, y + h - 150, third, 150)
    for (const cx of [px, px + third]) { pane.fillStyle = spot(pane, cx, y + h, 170, [[0, 'rgba(150,180,192,.24)'], [1, 'rgba(150,180,192,0)']]); pane.fillRect(px, y + h - 170, third, 170) }
  }
  pane.globalCompositeOperation = 'destination-out'
  for (let i = 0; i < 11; i++) {
    let [dx, dy] = [x + 30 + roll() * (w - 60), y + h - 74 + roll() * 34]
    pane.strokeStyle = 'rgba(0,0,0,.2)'
    pane.lineWidth = 2 + roll() * 2
    pane.lineCap = 'round'
    pane.beginPath(); pane.moveTo(dx, dy)
    while (dy < y + h - 14 - roll() * 40) { dy += 12; dx += roll() * 3 - 1.5; pane.lineTo(dx, dy) }
    pane.stroke()
  }
  pane.globalCompositeOperation = 'source-over'
  for (let i = 0; i < 90; i++) {
    const [dx, dy, r] = [x + roll() * w, y + h - 4 - roll() ** 1.8 * 130, 0.8 + roll() * 1.7]
    const warm = Math.max(0, 1 - Math.abs(dx - LAMP.x) / 260)
    pane.fillStyle = `rgba(${170 + 70 * warm},${190 + 5 * warm},${200 - 60 * warm},${0.22 + 0.3 * roll()})`
    pane.beginPath(); pane.arc(dx, dy, r, 0, 7); pane.fill()
  }
  // 灯映在玻璃上，淡淡一团
  pane.fillStyle = spot(pane, LAMP.x - 34, LAMP.y - 34, 210, [[0, 'rgba(255,186,110,.30)'], [0.3, 'rgba(230,150,80,.13)'], [1, 'rgba(200,120,60,0)']])
  pane.fillRect(x, y, w, h)
  pane.fillStyle = shade(pane, 'line', [x, y, x + w * 0.5, y + h], [[0.2, 'rgba(160,190,205,0)'], [0.3, 'rgba(160,190,205,.045)'], [0.42, 'rgba(160,190,205,0)']])
  pane.fillRect(x, y, w, h)
  // 只画在窗洞里，窗棂、窗帘和东西后面
  c.save()
  c.globalCompositeOperation = 'destination-over'
  c.drawImage(pane.canvas, x, y, w, h, x, y, w, h)
  c.restore()
}
function paintLamp(c) {
  const { x, y } = LAMP
  box(c, shade(c, 'line', [x - 40, 0, x + 40, 0], [[0, '#5d3f2c'], [0.4, '#c98f5c'], [1, '#4c3427']]), x - 38, 786, 76, 9, 4)
  c.fillStyle = shade(c, 'line', [x - 28, 0, x + 28, 0], [[0, '#33485a'], [0.35, '#8fa3a8'], [0.6, '#5d7480'], [1, '#22323f']])
  c.beginPath(); c.moveTo(x - 7, 712); c.bezierCurveTo(x - 9, 734, x - 34, 742, x - 30, 768); c.bezierCurveTo(x - 27, 784, x - 18, 787, x, 787); c.bezierCurveTo(x + 18, 787, x + 27, 784, x + 30, 768); c.bezierCurveTo(x + 34, 742, x + 9, 734, x + 7, 712); c.fill()
  box(c, 'rgba(255,196,120,.5)', x - 7, 712, 14, 5)
  // 灯罩：布的，中间最亮，但不发白
  const cloth = [[x - 34, y - 48], [x + 34, y - 48], [x + 62, y + 42], [x - 62, y + 42]]
  shape(c, '#c47a3c', cloth)
  shape(c, spot(c, x, y + 10, 78, [[0, '#ffdc9c'], [0.4, '#fbbf73'], [0.8, 'rgba(226,144,74,.75)'], [1, 'rgba(190,108,52,0)']]), cloth)
  c.strokeStyle = 'rgba(120,62,26,.10)'; c.lineWidth = 1
  for (let i = -8; i <= 8; i++) { c.beginPath(); c.moveTo(x + i * 4.1, y - 48); c.lineTo(x + i * 7.5, y + 42); c.stroke() }
  box(c, '#a8642f', x - 35, y - 50, 70, 4, 2); box(c, '#b87035', x - 63, y + 39, 126, 5, 2)
  c.save()
  c.globalCompositeOperation = 'lighter'
  c.fillStyle = spot(c, x, y, 260, [[0, 'rgba(255,170,90,.20)'], [0.4, 'rgba(220,130,60,.08)'], [1, 'rgba(180,100,40,0)']])
  c.fillRect(x - 260, y - 260, 520, 520)
  c.restore()
}
/** 小缸：水、细沙、两丛水草。里面没有鱼 */
function paintTank(c) {
  const { x, y, w, h, top } = TANK
  const roll = dice(47)
  c.save()
  c.beginPath(); c.roundRect(x, y, w, h, 6); c.clip()
  c.fillStyle = shade(c, 'line', [x, 0, x + w, 0], [[0, 'rgba(66,120,118,.86)'], [0.35, 'rgba(34,88,100,.84)'], [1, 'rgba(16,52,72,.86)']])
  c.fillRect(x, top, w, h)
  c.fillStyle = shade(c, 'line', [0, top, 0, y + h], [[0, 'rgba(150,205,195,.24)'], [0.4, 'rgba(60,130,130,0)'], [1, 'rgba(6,24,38,.42)']])
  c.fillRect(x, top, w, h)
  for (const [px, tall, lean] of [[x + 150, 84, 6], [x + 160, 62, 14], [x + 141, 58, -10], [x + 34, 50, -6], [x + 42, 66, 7]]) {
    c.strokeStyle = `rgba(${36 + roll() * 20},${84 + roll() * 24},${74 + roll() * 10},.9)`
    c.lineWidth = 3
    c.lineCap = 'round'
    c.beginPath(); c.moveTo(px, y + h - 14); c.quadraticCurveTo(px - lean, y + h - 14 - tall * 0.5, px + lean, y + h - 14 - tall); c.stroke()
    for (let k = 0.25; k < 1; k += 0.16) { c.fillStyle = c.strokeStyle; c.beginPath(); c.ellipse(px + lean * (2 * k * k - k) + (k * 100 % 2 < 1 ? 5 : -5), y + h - 14 - tall * k, 7, 2.4, k * 100 % 2 < 1 ? -0.6 : 0.6, 0, 7); c.fill() }
  }
  c.fillStyle = shade(c, 'line', [x, 0, x + w, 0], [[0, '#a68a62'], [0.5, '#6e6a58'], [1, '#3b4a50']])
  c.beginPath(); c.moveTo(x, y + h - 17); c.bezierCurveTo(x + 60, y + h - 25, x + 120, y + h - 10, x + w, y + h - 19); c.lineTo(x + w, y + h); c.lineTo(x, y + h); c.fill()
  for (const [sx, r] of [[x + 86, 9], [x + 102, 6], [x + 182, 8]]) { c.fillStyle = '#4b5f66'; c.beginPath(); c.ellipse(sx, y + h - 16, r * 1.3, r * 0.8, 0, 0, 7); c.fill(); c.fillStyle = 'rgba(200,190,150,.2)'; c.beginPath(); c.ellipse(sx - 2, y + h - 19, r * 0.7, r * 0.3, 0, 0, 7); c.fill() }
  c.restore()
  box(c, 'rgba(196,226,216,.5)', x + 2, top - 1, w - 4, 2)
  c.strokeStyle = 'rgba(170,200,205,.42)'; c.lineWidth = 2
  c.beginPath(); c.roundRect(x, y, w, h, 6); c.stroke()
  box(c, 'rgba(255,206,140,.5)', x + 3, y + 8, 2.5, h - 18, 2)
  box(c, 'rgba(210,230,235,.10)', x + 16, y + 10, 12, h - 34, 6)
}

// ---- 水光：两层慢慢变形的水纹叠着，只在两层都亮的地方亮 ----
const WATER = `
precision highp float;
uniform vec2 size; uniform float time; uniform float corner;
vec2 toss(vec2 p) { p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3))); return fract(sin(p) * 43758.5453); }
float net(vec2 p, float t) {
  vec2 cell = floor(p), at = fract(p);
  float a = 9.0, b = 9.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y)), r = toss(cell + g);
    vec2 d = g + 0.5 + 0.42 * sin(t + 6.2831 * r) - at;
    float l = length(d);
    if (l < a) { b = a; a = l; } else if (l < b) b = l;
  }
  return 1.0 - smoothstep(0.0, 0.62, b - a);
}
float water(vec2 p, float t) {
  p += 0.22 * vec2(sin(p.y * 1.7 + t * 0.6), cos(p.x * 1.3 - t * 0.5));
  float a = net(p, t), b = net(p * 1.37 + 7.3, t * 0.8 + 2.0);
  return 0.75 * a * b * b + 0.42 * a * a * a;
}
void main() {
  vec2 px = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y) / size * vec2(1920.0, mix(190.0, 1080.0, corner));
  float light; vec3 tint;
  if (corner < 0.5) {
    float z = 520.0 / (560.0 - px.y);
    vec2 p = vec2((px.x - 900.0) * z / 165.0, z * 7.6);
    float near = exp(-pow((px.x - 930.0) / 520.0, 2.0)) * smoothstep(0.0, 60.0, px.y + 24.0) * (1.0 - smoothstep(146.0, 152.0, px.y));
    light = water(p, time) * near * 0.6;
    tint = mix(vec3(0.42, 0.64, 0.72), vec3(0.92, 0.66, 0.40), 0.75 * exp(-pow((px.x - 620.0) / 260.0, 2.0)));
  } else {
    float far = max(smoothstep(520.0, 0.0, distance(px, vec2(1920.0, 0.0))), smoothstep(620.0, 0.0, distance(px, vec2(0.0, 1080.0))));
    light = water(px / 190.0, time) * far * far * 0.26;
    tint = vec3(0.36, 0.62, 0.74);
  }
  gl_FragColor = vec4(tint * light, light);
}`
/** 没有 WebGL 就没有水光，别的照样 */
function waterOn(canvas) {
  const gl = canvas.getContext('webgl', { premultipliedAlpha: true, antialias: false, powerPreference: 'low-power' })
  if (!gl) return () => {}
  const build = () => {
    const program = gl.createProgram()
    for (const [kind, code] of [[gl.VERTEX_SHADER, 'attribute vec2 at; void main() { gl_Position = vec4(at, 0.0, 1.0); }'], [gl.FRAGMENT_SHADER, WATER]]) {
      const s = gl.createShader(kind)
      gl.shaderSource(s, code)
      gl.compileShader(s)
      gl.attachShader(program, s)
    }
    gl.linkProgram(program)
    gl.useProgram(program)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.bindAttribLocation(program, 0, 'at')
    gl.vertexAttribPointer(gl.getAttribLocation(program, 'at'), 2, gl.FLOAT, false, 0, 0)
    return Object.fromEntries(['size', 'time', 'corner'].map(n => [n, gl.getUniformLocation(program, n)]))
  }
  let at = build()
  canvas.addEventListener('webglcontextlost', e => e.preventDefault())
  canvas.addEventListener('webglcontextrestored', () => { at = build() })
  return (time, corner) => {
    if (gl.isContextLost()) return
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.uniform2f(at.size, canvas.width, canvas.height)
    gl.uniform1f(at.time, time)
    gl.uniform1f(at.corner, corner)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
}

// ---- 会动的几样 ----
/** 海面上的月光：一小条一小条，各自慢慢亮、慢慢暗 */
const glints = (() => {
  const roll = dice(71)
  return Array.from({ length: 64 }, () => {
    const k = roll() ** 1.4
    return { x: MOON.x + (roll() + roll() - 1) * (16 + k * 105), y: SEA + 5 + k * 236, long: 5 + k * 30 * (0.5 + roll()), thick: 0.7 + k * 1.7, speed: 0.25 + roll() * 0.4, from: roll() * 7 }
  })
})()
function drawSea(c, t) {
  c.clearRect(GLASS.x, GLASS.y, GLASS.w, GLASS.h)
  for (const g of glints) {
    const lit = Math.max(0, Math.sin(t * g.speed + g.from)) ** 1.5
    if (lit < 0.03) continue
    c.fillStyle = `rgba(206,214,200,${lit * 0.5})`
    c.beginPath()
    c.ellipse(g.x + Math.sin(t * 0.2 + g.from) * 3, g.y, g.long, g.thick, 0, 0, 7)
    c.fill()
  }
  // 远处那点光：两分半钟一趟，路上约一分半，两头慢慢出来、慢慢没掉
  const k = (t + 40) % 150 / 95
  if (k < 1) {
    const [sx, sy] = [GLASS.x + 40 + k * 640, SEA - 4]
    const lit = Math.min(1, k * 9, (1 - k) * 9) * (0.85 + 0.15 * Math.sin(t * 1.1))
    c.fillStyle = spot(c, sx, sy, 15, [[0, `rgba(255,206,140,${0.5 * lit})`], [1, 'rgba(255,180,100,0)']])
    c.fillRect(sx - 15, sy - 15, 30, 30)
    c.fillStyle = `rgba(255,222,170,${lit})`
    c.beginPath(); c.arc(sx, sy, 1.9, 0, 7); c.fill()
    c.fillStyle = `rgba(255,200,130,${0.22 * lit})`
    for (let i = 0; i < 4; i++) c.fillRect(sx - 3 + i % 2, SEA + 5 + i * 5, 6 - i, 1.4)
  }
}
/** 一串气泡冒完，歇一会儿再来一串 */
const strings = [{ x: 62, every: 7.5, from: 0, n: 7 }, { x: 118, every: 11, from: 4, n: 5 }]
function drawBubbles(c, t) {
  const tall = TANK.y + TANK.h - 20 - TANK.top
  c.clearRect(0, 0, TANK.w, TANK.h)
  for (const s of strings) for (let i = 0; i < s.n; i++) {
    const age = (t + s.from) % s.every - i * 0.34
    const k = age / 2.7
    if (k < 0 || k > 1) continue
    const size = 1.3 + k * 1.5 + i % 3 * 0.5
    const [bx, by] = [s.x + Math.sin(age * 3.2 + i * 2) * (1 + k * 3), TANK.h - 20 - k * tall]
    c.strokeStyle = `rgba(214,238,232,${0.75 * Math.min(1, k * 6, (1 - k) * 12)})`
    c.lineWidth = 1
    c.beginPath(); c.arc(bx, by, size, 0, 7); c.stroke()
    c.fillStyle = 'rgba(255,226,180,.55)'
    c.fillRect(bx - size * 0.5, by - size * 0.6, 1.2, 1.2)
  }
}

// ---- 玩游戏时：很深的蓝 ----
function paintDeep() {
  const c = sheet()
  c.fillStyle = shade(c, 'line', [0, 0, W * 0.5, H], [[0, '#081523'], [0.6, '#0a1a2a'], [1, '#07121e']])
  c.fillRect(0, 0, W, H)
  c.fillStyle = spot(c, 1700, 760, 620, [[0, 'rgba(38,74,98,.42)'], [1, 'rgba(20,48,70,0)']])
  c.fillRect(0, 0, W, H)
  // 她身后留一点灯的暖色
  c.fillStyle = spot(c, 1880, 1060, 420, [[0, 'rgba(214,136,70,.20)'], [0.5, 'rgba(150,90,50,.07)'], [1, 'rgba(120,70,40,0)']])
  c.fillRect(0, 0, W, H)
  grain(c, W, H, 0.06)
  return c.canvas
}

/** 返回 { show(要不要, 玩游戏时留给游戏的那块) } */
function startBackdrop(el) { // eslint-disable-line no-unused-vars
  const layer = (canvas, css = '') => { canvas.style.cssText = `position:absolute;left:0;top:0;${css}`; return canvas }
  let night, deep, mode, last = -1
  const water = document.createElement('canvas')
  const drawWater = waterOn(water)
  const from = performance.now()
  const now = () => window.backdropClock ?? (performance.now() - from) / 1000

  function makeNight() {
    const sea = sheet(GLASS.w, GLASS.h)
    sea.translate(-GLASS.x, -GLASS.y)
    const bubbles = sheet(TANK.w, TANK.h)
    return {
      sea, bubbles,
      layers: [layer(paintOutside()), layer(sea.canvas, `left:${GLASS.x}px;top:${GLASS.y}px`), layer(paintRoom()), layer(bubbles.canvas, `left:${TANK.x}px;top:${TANK.y}px`)],
    }
  }
  function draw() {
    const t = now()
    if (mode === 'night') { drawSea(night.sea, t); drawBubbles(night.bubbles, t); drawWater(t * 0.42 + 20, 0) } else drawWater(t * 0.3 + 20, 1)
  }
  // 都很慢，一秒二十来帧就够顺
  function tick(at) {
    if (!mode) return
    requestAnimationFrame(tick)
    if (at - last < 45) return
    last = at
    draw()
  }
  return {
    show(on, hole) {
      const want = !on ? undefined : hole ? 'deep' : 'night'
      if (want === mode) return
      const idle = !mode
      mode = want
      if (!want) return el.replaceChildren()
      if (want === 'night') {
        night ??= makeNight()
        Object.assign(water, { width: 640, height: 64 })
        layer(water, `width:${W}px;height:190px;mix-blend-mode:screen`)
        el.replaceChildren(...night.layers, water)
      } else {
        deep ??= layer(paintDeep())
        Object.assign(water, { width: 320, height: 180 })
        layer(water, `width:${W}px;height:${H}px;mix-blend-mode:screen`)
        el.replaceChildren(deep, water)
      }
      draw()
      if (idle) requestAnimationFrame(tick)
    },
  }
}
