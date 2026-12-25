import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'

// Live2D 模型：在本机找到文件，整理出她能用的表情和动作。画在舞台页里（ui/live2d.js）。

/** 三个网页组件不进仓库，用 live2d-setup.mjs 下到 $DSH_HOME/fish-live/live2d/。 */
export const LIBS = ['live2dcubismcore.min.js', 'pixi.min.js', 'cubism.min.js']

const TYPES = { '.json': 'application/json', '.moc3': 'application/octet-stream', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }
/**
 * 很多模型不带表情文件。Live2D 的标准参数名是通用的，拿它们拼几个，模型没有的参数就不写。
 * face 一直保持到换下一个，写了 hold（毫秒）就到时自己收回来；move 是 [毫秒, 参数] 的关键帧，加在原来的姿势上，做完就没了。
 */
export const PRESETS = {
  开心: { face: { ParamMouthForm: 1, ParamEyeLSmile: 1, ParamEyeRSmile: 1, ParamEyeLOpen: 0.7, ParamEyeROpen: 0.7, ParamBrowLY: 1, ParamBrowRY: 1, ParamCurlSmile: 0.85, ParamAngleY: 5, ParamAngleZ: 7 } },
  大笑: { face: { ParamMouthForm: 1, ParamEyeLSmile: 1, ParamEyeRSmile: 1, ParamEyeLOpen: 0, ParamEyeROpen: 0, ParamCurlSmile: 0.85, ParamAngleY: 8 } },
  害羞: { face: { ParamCheek: 1, ParamMouthForm: 0.6, ParamEyeLOpen: 0.65, ParamEyeROpen: 0.65, ParamEyeBallX: 0.9, ParamEyeBallY: -0.5, ParamBrowLAngle: -1, ParamBrowRAngle: -1, ParamAngleX: -18, ParamAngleY: -10, ParamAngleZ: -14, ParamBodyAngleZ: -4 } },
  难过: { face: { ParamCheek: 0, ParamMouthForm: -1, ParamEyeLOpen: 0.8, ParamEyeROpen: 0.8, ParamEyeBallY: 0.5, ParamBrowLAngle: -1, ParamBrowRAngle: -1, ParamBrowLY: 1, ParamBrowRY: 1, ParamAngleY: -18, ParamAngleZ: -8 } },
  生气: { face: { ParamMouthForm: -1, ParamEyeLOpen: 0.55, ParamEyeROpen: 0.55, ParamEyeBallY: 0.4, ParamBrowLAngle: 1, ParamBrowRAngle: 1, ParamBrowLY: -1, ParamBrowRY: -1, ParamAngleY: -18 } },
  惊讶: { hold: 1500, face: { ParamMouthForm: -0.6, ParamMouthOpenY: 0.5, ParamBrowLY: 1, ParamBrowRY: 1, ParamAngleY: 14, ParamBodyAngleY: 6 } },
  眨眼: { move: [[0, {}], [120, { ParamEyeLOpen: -1, ParamMouthForm: 0.6 }], [650, { ParamEyeLOpen: -1, ParamMouthForm: 0.6 }], [850, {}]] },
  点头: { move: [[0, {}], [200, { ParamAngleY: -22 }], [420, { ParamAngleY: 4 }], [640, { ParamAngleY: -18 }], [900, {}]] },
  摇头: { move: [[0, {}], [220, { ParamAngleX: -28 }], [540, { ParamAngleX: 28 }], [860, { ParamAngleX: -22 }], [1150, {}]] },
  歪头: { move: [[0, {}], [300, { ParamAngleZ: 20, ParamBodyAngleZ: 4 }], [1500, { ParamAngleZ: 20, ParamBodyAngleZ: 4 }], [1900, {}]] },
  打招呼: { move: [[0, {}], ...[1, -1, 1, -1].map((side, i) => [350 + i * 500, { ParamAngleZ: 18 * side, ParamBodyAngleZ: 8 * side, ParamMouthForm: 1, ParamEyeLSmile: 1, ParamEyeRSmile: 1 }]), [2250, {}]] },
}

const NAME = /^[^[\]【】\s]{1,12}$/

function walk(dir, depth = 3) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const path = join(dir, e.name)
    return e.isDirectory() ? (depth ? walk(path, depth - 1) : []) : [path]
  })
}
const json = file => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))

/**
 * config：{ model: 文件夹或 .model3.json, cues: { 标记名: 文件名、预设名，或 {face}/{move} }, scale, x, y }。
 * 返回 { cues, info, file(路径) }；cues 是标记名，info 给舞台页，file 按网址里的路径找文件。
 */
export function loadModel(config, libDir) {
  const missing = LIBS.filter(f => !existsSync(join(libDir, f)))
  if (missing.length) throw new Error('缺网页组件：' + missing.join('、') + '。先跑 live2d-setup.mjs。')
  let main = config.model
  if (!existsSync(main)) throw new Error('找不到模型。')
  if (statSync(main).isDirectory()) {
    const found = readdirSync(main).filter(f => f.endsWith('.model3.json'))
    if (found.length !== 1) throw new Error('文件夹里要正好有一个 .model3.json。')
    main = join(main, found[0])
  }
  const dir = realpathSync(dirname(main))
  const files = walk(dir)
  const url = f => relative(dir, f).split(sep).join('/')
  const model = json(main)
  const refs = model.FileReferences

  // VTube Studio 的模型常常不在 model3.json 里登记表情和动作，直接看文件夹里有什么
  const idle = files.filter(f => f.endsWith('.vtube.json')).map(f => json(f).FileReferences?.IdleAnimation).find(Boolean)
  const pick = end => files.filter(f => f.endsWith(end)).map(f => ({ name: basename(f, end), file: url(f) }))
  const expressions = pick('.exp3.json')
  const motions = pick('.motion3.json')
  const isIdle = m => idle ? basename(m.file) === basename(idle) : /idle|待机/i.test(m.name)
  const acts = motions.filter(m => !isIdle(m))
  refs.Expressions = expressions.map(e => ({ Name: e.name, File: e.file }))
  refs.Motions = { Idle: motions.filter(isIdle).map(m => ({ File: m.file })), Act: acts.map(m => ({ File: m.file })) }

  const moc = readFileSync(join(dir, refs.Moc))
  const has = id => moc.includes(id + '\0')
  const only = face => Object.fromEntries(Object.entries(face).filter(([id]) => has(id)))
  /** 去掉模型没有的参数；一个也不剩就是做不了 */
  function trim(cue) {
    if (cue.expression !== undefined || cue.motion !== undefined) return cue
    const out = cue.face ? { ...cue, face: only(cue.face) } : { move: cue.move.map(([at, pose]) => [at, only(pose)]) }
    return (out.face ? [out.face] : out.move.map(m => m[1])).some(p => Object.keys(p).length) ? out : undefined
  }

  const known = new Map([
    ...Object.entries(PRESETS),
    ...expressions.map(e => [e.name, { expression: e.name }]),
    ...acts.map((m, i) => [m.name, { motion: i }]),
  ])
  const cues = {}
  for (const [name, want] of Object.entries(config.cues ?? Object.fromEntries([...known.keys()].map(k => [k, k])))) {
    if (!NAME.test(name)) {
      if (config.cues) throw new Error(`cues 里的「${name}」：标记名最多 12 个字，不能有空格和方括号。`)
      continue
    }
    const cue = trim(typeof want === 'object' ? want : known.get(basename(want).replace(/\.(exp3|motion3)\.json$/, '')) ?? { move: [] })
    if (cue) cues[name] = cue
    else if (config.cues) throw new Error(`cues 里的「${name}」：模型做不了。`)
  }

  const group = name => model.Groups?.find(g => g.Name === name)?.Ids ?? []
  const orElse = (ids, usual) => ids.length ? ids : usual
  return {
    cues: Object.keys(cues),
    info: {
      model: 'model/' + encodeURIComponent(basename(main)), cues,
      eyes: orElse(group('EyeBlink'), ['ParamEyeLOpen', 'ParamEyeROpen']), mouth: orElse(group('LipSync'), ['ParamMouthOpenY']),
      scale: config.scale ?? 1, x: config.x ?? 0, y: config.y ?? 0,
    },
    /** 只给模型文件夹里那几类文件，别的一概没有 */
    file(path) {
      const type = TYPES[extname(path).toLowerCase()]
      if (!type || path.includes('\0')) return
      if (path === basename(main)) return { type, body: JSON.stringify(model) }
      const full = resolve(dir, path)
      if (!full.startsWith(dir + sep) || !existsSync(full) || !realpathSync(full).startsWith(dir + sep)) return
      return { type, body: readFileSync(full) }
    },
  }
}
