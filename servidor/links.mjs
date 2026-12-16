// Baja la imagen o el video de un link de cualquier red social (misma lógica que el bot waST:
// FxTwitter para X, página de TikTok para fotos, link directo y, para todo lo demás, yt-dlp).
// Devuelve { file, kind: 'image' | 'video', ext } con el archivo en una carpeta temporal.
import fs from 'fs/promises'
import { createWriteStream } from 'fs'
import os from 'os'
import path from 'path'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { Readable } from 'stream'
import { pipeline } from 'stream/promises'

const run = promisify(execFile)
const YTDLP = process.env.YTDLP_PATH || 'yt-dlp'
const MAX_MB = Number(process.env.MAX_MB || 300)
const MAX_BYTES = MAX_MB * 1024 * 1024
const BROWSER = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36' }

export class LinkError extends Error {}

/** Tipo según los primeros bytes. */
async function sniff(file) {
  const fh = await fs.open(file)
  const b = Buffer.alloc(12)
  await fh.read(b, 0, 12, 0)
  await fh.close()
  if (b.toString('ascii', 0, 4) === 'GIF8') return { kind: 'gif', ext: 'gif' }
  if (b[0] === 0xff && b[1] === 0xd8) return { kind: 'image', ext: 'jpg' }
  if (b.toString('hex', 0, 4) === '89504e47') return { kind: 'image', ext: 'png' }
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return { kind: 'image', ext: 'webp' }
  if (b.toString('ascii', 4, 8) === 'ftyp' && /avif|heic|heix|mif1/.test(b.toString('ascii', 8, 12))) return { kind: 'image', ext: 'heic' }
  return { kind: 'video', ext: 'mp4' }
}

async function save(url, dir, headers = {}) {
  const res = await fetch(url, { signal: AbortSignal.timeout(60_000), headers: { ...BROWSER, ...headers }, redirect: 'follow' })
  if (!res.ok || !res.body) return null
  if (Number(res.headers.get('content-length') || 0) > MAX_BYTES) throw new LinkError(`El archivo pasa de ${MAX_MB} MB.`)
  const file = path.join(dir, 'directo')
  await pipeline(Readable.fromWeb(res.body), createWriteStream(file))
  if ((await fs.stat(file)).size > MAX_BYTES) throw new LinkError(`El archivo pasa de ${MAX_MB} MB.`)
  return { file, type: res.headers.get('content-type') || '' }
}

async function fetchDirect(url, dir) {
  const head = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(15_000), headers: BROWSER, redirect: 'follow' }).catch(() => null)
  if (!head?.ok || !/^(image|video)\//.test(head.headers.get('content-type') || '')) return null
  return (await save(url, dir))?.file ?? null
}

// X/Twitter: la API pública de FxTwitter da el archivo directo.
async function fetchTweet(url, dir) {
  const m = url.match(/^https?:\/\/(?:www\.|mobile\.)?(?:twitter|x|fxtwitter|vxtwitter|fixupx)\.com\/([^/]+)\/status\/(\d+)/i)
  if (!m) return null
  const res = await fetch(`https://api.fxtwitter.com/${m[1]}/status/${m[2]}`, { signal: AbortSignal.timeout(20_000) })
  if (!res.ok) return null
  const media = (await res.json())?.tweet?.media?.all?.[0]
  if (!media?.url) return null
  return (await save(media.url, dir))?.file ?? null
}

const tiktokPhotoId = (url) => url.match(/^https?:\/\/(?:[\w-]+\.)?tiktok\.com\/[^?#]*\/photo\/(\d+)/i)?.[1] ?? null

// TikTok de fotos: yt-dlp no los soporta; la página trae las imágenes.
async function fetchTiktokPhoto(url, dir) {
  if (!/^https?:\/\/(?:[\w-]+\.)?(?:tiktok\.com|t\.co)\//i.test(url)) return null
  let id = tiktokPhotoId(url)
  if (!id) {
    const res = await fetch(url, { signal: AbortSignal.timeout(20_000), headers: { 'user-agent': 'curl/8.0' } })
    id = tiktokPhotoId(res.url)
    await res.body?.cancel()
  }
  if (!id) return null
  const res = await fetch(`https://www.tiktok.com/@x/video/${id}`, { signal: AbortSignal.timeout(20_000), headers: BROWSER })
  const json = (await res.text()).match(/<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>(.*?)<\/script>/s)?.[1]
  if (!json) return null
  const item = JSON.parse(json).__DEFAULT_SCOPE__?.['webapp.video-detail']?.itemInfo?.itemStruct
  for (const link of item?.imagePost?.images?.[0]?.imageURL?.urlList || []) {
    const got = await save(link, dir, { referer: 'https://www.tiktok.com/' }).catch(() => null)
    if (got) return got.file
  }
  return null
}

async function ytdlp(url, dir) {
  try {
    await run(YTDLP, [
      '--no-playlist', '--playlist-items', '1', '--no-warnings', '--quiet', '--socket-timeout', '20',
      '--max-filesize', `${MAX_MB}M`,
      // mp4 H.264 hasta 1080p si existe (lo edita cualquier Android); si no, lo mejor que haya.
      '-f', 'bv*[height<=1080][vcodec^=avc1]+ba[ext=m4a]/b[height<=1080][ext=mp4]/bv*[height<=1080]+ba/b[height<=1080]/b',
      '--merge-output-format', 'mp4', '--remux-video', 'mp4',
      '-o', path.join(dir, 'video.%(ext)s'), '--', url,
    ], { timeout: 240_000, maxBuffer: 5 * 1024 * 1024 })
    const files = (await fs.readdir(dir)).filter((f) => f.startsWith('video.') && !f.endsWith('.part'))
    return files.length ? path.join(dir, files[0]) : null
  } catch (err) {
    console.error('yt-dlp:', (err.stderr || err.message || '').toString().trim().split('\n').at(-1))
    return null
  }
}

/** GIF -> mp4, para poder editarlo como video. */
async function gifToMp4(file, dir) {
  const out = path.join(dir, 'gif.mp4')
  await run('ffmpeg', ['-y', '-i', file, '-movflags', 'faststart', '-pix_fmt', 'yuv420p', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', out], { timeout: 120_000 })
  return out
}

export async function downloadLink(url) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ghost-'))
  try {
    const file =
      (await fetchTweet(url, dir).catch((e) => { if (e instanceof LinkError) throw e; return null })) ??
      (await fetchTiktokPhoto(url, dir).catch(() => null)) ??
      (await fetchDirect(url, dir).catch((e) => { if (e instanceof LinkError) throw e; return null })) ??
      (await ytdlp(url, dir))
    if (!file) throw new LinkError('No se pudo sacar nada de ese link. Revisa que sea público y tenga imagen o video.')
    let { kind, ext } = await sniff(file)
    let final = file
    if (kind === 'gif') { final = await gifToMp4(file, dir); kind = 'video'; ext = 'mp4' }
    return { dir, file: final, kind, ext }
  } catch (e) {
    await fs.rm(dir, { recursive: true, force: true })
    throw e
  }
}
