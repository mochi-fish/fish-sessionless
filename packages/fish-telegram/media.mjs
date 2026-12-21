import { execFile } from 'node:child_process'
import { gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'

export const digest = bytes => createHash('sha256').update(bytes).digest('hex')

function ffmpeg(input, args, signal) {
  return new Promise((resolve, reject) => {
    const child = execFile('ffmpeg', [
      '-nostdin', '-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'pipe',
      ...args, 'pipe:1',
    ], { windowsHide: true, timeout: 15000, signal, encoding: 'buffer', maxBuffer: 24 * 1024 * 1024 },
    (err, result) => err ? reject(new Error('FFmpeg 无法转换这张贴纸')) : resolve(result))
    child.stdin.on('error', reject)
    child.stdin.end(input)
  })
}

// One contact sheet keeps all four moments together, even with a one-image host limit.
let kit
async function frames(data, video, signal) {
  const side = 256
  const bytes = side * side * 4
  const raw = video && await ffmpeg(data, [
    '-c:v', 'libvpx-vp9', '-f', 'matroska', '-i', 'pipe:0', '-an', '-frames:v', '90',
    '-vf', 'scale=256:256:force_original_aspect_ratio=decrease,format=rgba,pad=256:256:(ow-iw)/2:(oh-ih)/2:color=white@0',
    '-pix_fmt', 'rgba', '-f', 'rawvideo',
  ], signal)
  const json = !video && gunzipSync(data, { maxOutputLength: 4 * 1024 * 1024 }).toString('utf8')
  kit ??= import('canvaskit-wasm/full').then(m => m.default())
  const sk = await kit
  const animation = video ? null : sk.MakeAnimation(json)
  const surface = sk.MakeSurface(512, 512)
  try {
    const canvas = surface.getCanvas()
    canvas.clear(sk.TRANSPARENT)
    for (let i = 0; i < 4; i++) {
      const t = (i + 0.5) / 4
      const rect = sk.XYWHRect(i % 2 * side, Math.floor(i / 2) * side, side, side)
      if (video) {
        const start = Math.floor(t * (raw.length / bytes)) * bytes
        const image = sk.MakeImage({
          width: side, height: side, colorType: sk.ColorType.RGBA_8888,
          alphaType: sk.AlphaType.Unpremul, colorSpace: sk.ColorSpace.SRGB,
        }, raw.subarray(start, start + bytes), side * 4)
        try { canvas.drawImage(image, rect[0], rect[1]) }
        finally { image.delete() }
      } else {
        animation.seek(t)
        animation.render(canvas, rect)
      }
    }
    surface.flush()
    const sheet = surface.makeImageSnapshot()
    try { return Buffer.from(sheet.encodeToBytes()) }
    finally { sheet.delete() }
  } finally {
    animation?.delete()
    surface.dispose()
  }
}

function picture(data, preview) {
  const ext = data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff ? 'jpeg'
    : data.toString('hex', 0, 8) === '89504e470d0a1a0a' ? 'png'
    : data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP' ? 'webp' : null
  if (!ext) throw new Error('不是支持的图片格式')
  return { data, mediaType: 'image/' + ext, name: 'telegram.' + ext, preview }
}

export async function previewOf(message, download, signal) {
  const s = message.sticker
  const original = s || message.photo?.at(-1) || message.document
  try {
    const data = await download(original, signal)
    if (s?.is_video || s?.is_animated) return picture(await frames(data, s.is_video, signal), 'frames')
    return picture(data, 'full')
  } catch {
    const small = original.thumbnail || message.photo?.at(-2)
    if (!small || signal.aborted) return
    try { return picture(await download(small, signal), 'thumbnail') }
    catch { return }
  }
}

export async function uploadSticker(data, ext, signal) {
  const animated = ext === '.gif'
  const args = ['-f', animated ? 'gif' : 'image2pipe', '-i', 'pipe:0', '-an', '-vf',
    'scale=512:512:force_original_aspect_ratio=decrease:force_divisible_by=2' + (animated ? ',fps=20' : '')]
  const output = await ffmpeg(data, args.concat(animated
    ? ['-t', '3', '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-auto-alt-ref', '0', '-b:v', '450k', '-deadline', 'realtime', '-f', 'webm']
    : ['-frames:v', '1', '-c:v', 'libwebp', '-quality', '85', '-f', 'webp']), signal)
  if (!output.length || output.length > (animated ? 256 : 512) * 1024) throw new Error('贴纸超出 Telegram 限制')
  return new File([output], animated ? 'meme.webm' : 'meme.webp', { type: animated ? 'video/webm' : 'image/webp' })
}

export async function forQQ(data, signal) {
  if (data.toString('ascii', 0, 4) === 'RIFF') {
    return ffmpeg(data, ['-f', 'image2pipe', '-i', 'pipe:0', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png'], signal)
  }
  const gif = ['-an', '-t', '3', '-filter_complex', 'fps=12,scale=256:256:force_original_aspect_ratio=decrease,split[a][b];[a]palettegen[p];[b][p]paletteuse', '-loop', '0', '-f', 'gif']
  if (data.readUInt32BE(0) === 0x1a45dfa3) {
    return ffmpeg(data, ['-c:v', 'libvpx-vp9', '-f', 'matroska', '-i', 'pipe:0', ...gif], signal)
  }
  const json = gunzipSync(data, { maxOutputLength: 4 * 1024 * 1024 }).toString('utf8')
  kit ??= import('canvaskit-wasm/full').then(m => m.default())
  const sk = await kit
  const animation = sk.MakeAnimation(json)
  const surface = sk.MakeSurface(256, 256)
  const parts = []
  try {
    const canvas = surface.getCanvas()
    const count = Math.min(36, Math.ceil(animation.duration() * 12))
    const info = { width: 256, height: 256, colorType: sk.ColorType.RGBA_8888, alphaType: sk.AlphaType.Unpremul, colorSpace: sk.ColorSpace.SRGB }
    for (let i = 0; i < count; ++i) {
      canvas.clear(sk.TRANSPARENT)
      animation.seek((i + 0.5) / count)
      animation.render(canvas, sk.XYWHRect(0, 0, 256, 256))
      parts.push(Buffer.from(canvas.readPixels(0, 0, info)))
    }
  } finally {
    animation?.delete()
    surface.dispose()
  }
  return ffmpeg(Buffer.concat(parts), ['-f', 'rawvideo', '-pixel_format', 'rgba', '-video_size', '256x256', '-framerate', '12', '-i', 'pipe:0', ...gif], signal)
}
