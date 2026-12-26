// 舞台页上的 Live2D 模型。只在配了模型时加载；三个组件由 live2d-setup.mjs 下好。
/* global PIXI */

/** 返回 { cue, think }，立刻能用；模型画出来时 body 有 modeled，没有就显示画的鱼 */
function startModel(base, info, mouthOpen) {
  let now // 正画着的那个
  let mood
  let thinking = false
  const at = { x: 0, y: 0, size: 1, room: 1 } // 主人在控制台上挪的；room 是她占画面右下角多大一块
  keep().catch(err => console.error('Live2D 没加载：' + err.message))
  return {
    cue(name) {
      const { move, motion } = info.cues[name] ?? {}
      if (!move && motion === undefined) mood = name
      now?.cue(name)
    },
    think(on) { thinking = on; now?.think(on) },
    arrange(to) { Object.assign(at, to); now?.place() },
    /** 她在画面上占的框，没画出来就没有 */
    box: () => now?.box(),
  }

  // 显卡重置、浏览器刚启动时，画面会整个丢掉，引擎自己接不回来：扔了重画一个
  async function keep() {
    await loadLibs(base)
    let wait = 500
    for (let tries = 1;; tries++) {
      const model = await stand(base, info, mouthOpen, at)
      const from = performance.now()
      if (!model.isLost()) {
        now = model
        if (mood) model.cue(mood)
        model.think(thinking)
        document.body.classList.add('modeled')
      }
      await model.lost
      now = undefined
      document.body.classList.remove('modeled')
      model.destroy()
      if (performance.now() - from > 60_000) wait = 500
      console.warn(`模型的画面丢了，${wait} 毫秒后重画（第 ${tries} 次）`)
      await new Promise(r => setTimeout(r, wait))
      wait = Math.min(wait * 2, 30_000)
    }
  }
}

async function loadLibs(base) {
  for (const name of ['live2dcubismcore.min.js', 'pixi.min.js', 'cubism.min.js']) {
    await new Promise((resolve, reject) => {
      const s = document.createElement('script')
      s.src = base + 'lib/' + name
      s.onload = resolve
      s.onerror = () => reject(new Error('加载不了 ' + name))
      document.head.append(s)
    })
  }
  PIXI.extensions.add(PIXI.live2d.Live2DPlugin)
}

async function stand(base, info, mouthOpen, at) {
  const app = new PIXI.Application()
  await app.init({ width: 1920, height: 1080, preference: 'webgl', backgroundAlpha: 0, antialias: true })
  let isLost = false
  const lost = new Promise(resolve => app.canvas.addEventListener('webglcontextlost', () => { isLost = true; resolve() }))
  let model
  try {
    model = await PIXI.live2d.Live2DModel.from(base + info.model, { autoFocus: false, autoHitTest: false, eyeBlink: false })
  } catch (err) {
    // 加载到一半画面丢了也会报错，那就重来；别的错重来也没用
    if (!isLost) { app.destroy({ removeView: true }); throw err }
    return { lost, isLost: () => true, destroy: () => app.destroy({ removeView: true }) }
  }
  const inner = model.internalModel
  app.canvas.id = 'model'
  document.getElementById('backdrop').after(app.canvas)
  app.stage.addChild(model)

  // 站在右下，留出下面的字幕
  model.anchor.set(0.5, 1)
  const place = () => {
    const [w, h] = [1920 * at.room, 1080 * at.room]
    model.scale.set(1)
    model.scale.set(Math.min(h * 0.9 / model.height, w * 0.45 / model.width) * info.scale * at.size)
    model.position.set(1920 - w + w * (0.76 + info.x) + 19.2 * at.x, 1080 + h * info.y + 10.8 * at.y)
  }
  place()

  const ids = names => names.map(n => inner.getIdSafe(n))
  const [eyes, mouth] = [ids(info.eyes), ids(info.mouth)]
  const core = inner.coreModel
  const face = new Map() // 参数 → { value, weight, on }：表情，慢慢变过去、慢慢收回来
  let moves = [] // 正在做的动作：{ frames, from }
  let blinkAt = performance.now() + 2000
  let last = performance.now()
  let release

  function pose() {
    const now = performance.now()
    const step = 1 - Math.exp((last - now) / 120)
    last = now
    for (const [id, f] of face) {
      f.weight += ((f.on ? 1 : 0) - f.weight) * step
      f.shown += (f.value - f.shown) * step
      if (!f.on && f.weight < 0.01) { face.delete(id); continue }
      core.setParameterValueById(inner.getIdSafe(id), f.shown, f.weight)
    }
    moves = moves.filter(m => now - m.from < m.frames.at(-1)[0])
    for (const { frames, from } of moves) {
      const i = Math.max(1, frames.findIndex(([at]) => at > now - from))
      const [[a, before], [b, after]] = [frames[i - 1], frames[i]]
      const k = (1 - Math.cos(Math.PI * (now - from - a) / (b - a))) / 2
      for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
        core.addParameterValueById(inner.getIdSafe(id), (before[id] ?? 0) * (1 - k) + (after[id] ?? 0) * k)
      }
    }
    // 眨眼用乘的：表情让她眯眼时不会被撑开
    const t = now - blinkAt
    if (t > 220) blinkAt = now + 1500 + Math.random() * 4000
    const lid = t < 0 || t > 220 ? 1 : Math.min(1, Math.abs(t - 100) / 120)
    for (const id of eyes) core.multiplyParameterValueById(id, lid)
    const open = mouthOpen()
    for (const id of mouth) core.setParameterValueById(id, Math.max(open, core.getParameterValueById(id)))
  }
  // 插在物理演算之前，头一动头发才会跟着甩
  const natural = inner.updateNaturalMovements.bind(inner)
  inner.updateNaturalMovements = (...args) => { natural(...args); pose() }

  return {
    /** 换表情或做动作。不认得的（包括「平常」）就是回到原样 */
    cue(name) {
      const cue = info.cues[name] ?? { face: {} }
      if (cue.move) return moves.push({ frames: cue.move, from: performance.now() })
      if (cue.motion !== undefined) return model.motion('Act', cue.motion, 3)
      clearTimeout(release)
      const relax = () => { for (const f of face.values()) f.on = false }
      relax()
      if (cue.hold) release = setTimeout(relax, cue.hold)
      for (const [id, value] of Object.entries(cue.face ?? {})) {
        const f = face.get(id) ?? { shown: value, weight: 0 }
        face.set(id, Object.assign(f, { value, on: true }))
      }
      const faces = inner.motionManager.expressionManager
      if (cue.expression !== undefined) model.expression(cue.expression)
      else if (faces) {
        faces.resetExpression()
        faces.currentExpression = faces.defaultExpression // 不然再换回同一个表情时，引擎以为没变
      }
    },
    /** 想事情的时候往上看 */
    think(on) { inner.focusController.focus(on ? 0.35 : 0, on ? 0.5 : 0) },
    place, lost,
    box: () => ({ x: model.x - model.width / 2, y: model.y - model.height, w: model.width, h: model.height }),
    isLost: () => isLost,
    /** 贴图留着，重画时还要用 */
    destroy() { clearTimeout(release); app.destroy({ removeView: true }, { children: true }) },
  }
}
