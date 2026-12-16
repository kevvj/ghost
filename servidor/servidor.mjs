// API de Ghost (cabecera x-ghost-key obligatoria):
//   GET /api/preparar?url=...  -> el servidor baja el link y responde { id, kind, ext, size }
//   GET /api/archivo?id=...    -> descarga ese archivo (una vez; se borra a los 15 min igual)
// Límite por IP y pocas descargas a la vez para no cargar el servidor.
import http from 'http'
import fs from 'fs'
import crypto from 'crypto'
import { execFile } from 'child_process'
import { downloadLink, LinkError } from './links.mjs'

const PORT = Number(process.env.PORT || 8200)
const KEY = process.env.GHOST_KEY || ''
const MAX_PARALLEL = 2
const PER_IP = 20 // links cada 10 min por IP
const TTL = 15 * 60_000

let running = 0
const queue = []
const hits = new Map()
const ready = new Map() // id -> { dir, file, kind, ext, size, at }

const slot = () => new Promise((ok) => (running < MAX_PARALLEL ? (running++, ok()) : queue.push(ok)))
const release = () => { const next = queue.shift(); if (next) next(); else running-- }
const drop = (id) => { const r = ready.get(id); if (!r) return; ready.delete(id); fs.rm(r.dir, { recursive: true, force: true }, () => {}) }

function limited(ip) {
  const now = Date.now()
  const list = (hits.get(ip) || []).filter((t) => now - t < 600_000)
  list.push(now)
  hits.set(ip, list)
  return list.length > PER_IP
}

setInterval(() => {
  const now = Date.now()
  for (const [ip, l] of hits) if (!l.some((t) => now - t < 600_000)) hits.delete(ip)
  for (const [id, r] of ready) if (now - r.at > TTL) drop(id)
}, 60_000).unref()

// yt-dlp al día sin reiniciar.
setInterval(() => execFile('yt-dlp', ['-U'], () => {}), 86_400_000).unref()

const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x')
  if (u.pathname === '/api/salud') return res.end('ok')
  if (req.method !== 'GET') return json(res, 405, { error: 'Método no permitido' })
  if (!KEY || req.headers['x-ghost-key'] !== KEY) return json(res, 401, { error: 'Sin permiso' })

  if (u.pathname === '/api/preparar') {
    const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').toString().split(',')[0].trim()
    if (limited(ip)) return json(res, 429, { error: 'Demasiados links seguidos, espera unos minutos.' })
    const link = u.searchParams.get('url') || ''
    if (!/^https?:\/\/\S+$/i.test(link) || link.length > 2000) return json(res, 400, { error: 'Ese link no es válido.' })
    await slot()
    try {
      const got = await downloadLink(link)
      const id = crypto.randomBytes(12).toString('hex')
      const size = fs.statSync(got.file).size
      ready.set(id, { ...got, size, at: Date.now() })
      console.log(new Date().toISOString(), 'ok', got.kind, Math.round(size / 1024), 'KB', link)
      return json(res, 200, { id, kind: got.kind, ext: got.ext, size })
    } catch (e) {
      console.error(new Date().toISOString(), 'falló', link, e.message)
      return json(res, e instanceof LinkError ? 422 : 500, { error: e instanceof LinkError ? e.message : 'No se pudo descargar ese link.' })
    } finally {
      release()
    }
  }

  if (u.pathname === '/api/archivo') {
    const id = u.searchParams.get('id') || ''
    const r = ready.get(id)
    if (!r) return json(res, 404, { error: 'Ya no está, vuelve a intentarlo.' })
    const type = r.kind === 'video' ? 'video/mp4' : `image/${r.ext === 'jpg' ? 'jpeg' : r.ext}`
    res.writeHead(200, {
      'content-type': type,
      'content-length': r.size,
      'content-disposition': `attachment; filename="ghost-${Date.now()}.${r.ext}"`,
    })
    const stream = fs.createReadStream(r.file)
    stream.pipe(res)
    res.on('finish', () => drop(id))
    return
  }

  json(res, 404, { error: 'No existe' })
}).listen(PORT, () => console.log('ghost api en', PORT))
