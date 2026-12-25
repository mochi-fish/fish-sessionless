// 舞台页上的 Live2D 模型。只在配了模型时加载；三个组件由 live2d-setup.mjs 下好。
/* global PIXI */
async function startModel(base, info, mouthOpen) {
  for (const name of ['live2dcubismcore.min.js', 'pixi.min.js', 'cubism.min.js']) {
    await new Promise((resolve, reject) => {
      const s = document.createElement('script')
      s.src = base + 'lib/' + name
      s.onload = resolve
      s.onerror = () => reject(new Error('加载不了 ' + name))
      document.head.append(s)
    })
  }
  const { Live2DModel, Live2DPlugin } = PIXI.live2d
  PIXI.extensions.add(Live2DPlugin)
  const app = new PIXI.Application()
  await app.init({ resizeTo: window, preference: 'webgl', backgroundAlpha: 0, antialias: true })
  const model = await Live2DModel.from(base + info.model, { autoFocus: false, autoHitTest: false, eyeBlink: false })
  const inner = model.internalModel
  app.canvas.id = 'model'
  document.body.prepend(app.canvas)
  app.stage.addChild(model)

  // 站在右下，留出下面的字幕
  model.anchor.set(0.5, 1)
  const place = () => {
    const [w, h] = [app.screen.width, app.screen.height]
    model.scale.set(1)
    model.scale.set(Math.min(h * 0.9 / model.height, w * 0.45 / model.width) * info.scale)
    model.position.set(w * (0.76 + info.x), h * (1 + info.y))
  }
  place()
  app.renderer.on('resize', place)

  const ids = names => names.map(n => inner.getIdSafe(n))
  const [eyes, mouth] = [ids(info.eyes), ids(info.mouth)]
  const core = inner.coreModel
  const face = new Map() // 参数 → { value, weight, on }：表情，慢慢变过去、慢慢收回来
  let moves = [] // 正在做的动作：{ frames, from }
  let blinkAt = performance.now() + 2000
  let last = performance.now()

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
      for (const f of face.values()) f.on = false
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
  }
}
