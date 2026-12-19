import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

export const name = 'image-zoom'
export const inject = ['webServer']

const ROUTE_PATH = '/image-zoom/open'
const MAX_BYTES = 50 * 1024 * 1024
const TEMP_ROOT = path.join(tmpdir(), 'dsh-image-open')
const MIME_EXTENSIONS = {
  'image/png': '.png',
  'image/apng': '.apng',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/bmp': '.bmp',
  'image/svg+xml': '.svg',
  'image/avif': '.avif',
  'image/tiff': '.tif',
  'image/x-icon': '.ico',
  'image/vnd.microsoft.icon': '.ico',
  'image/heic': '.heic',
  'image/heif': '.heif',
}

function json(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders,
  })
  res.end(body)
}

function requestError(status, code) {
  const error = new Error(code)
  error.status = status
  error.code = code
  return error
}

function normalizeMediaType(value) {
  const type = String(Array.isArray(value) ? value[0] : value || '').split(';')[0].trim().toLowerCase()
  return type
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let done = false
    const fail = (error) => {
      if (done) return
      done = true
      reject(error)
    }
    req.on('data', (chunk) => {
      if (done) return
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += buffer.length
      if (size > MAX_BYTES) {
        fail(requestError(413, 'image is too large'))
        return
      }
      chunks.push(buffer)
    })
    req.on('end', () => {
      if (done) return
      done = true
      const data = Buffer.concat(chunks)
      if (data.length === 0) reject(requestError(400, 'image body is empty'))
      else resolve(data)
    })
    req.on('error', fail)
  })
}

export function extensionFor(mediaType, originalName) {
  const known = MIME_EXTENSIONS[mediaType]
  if (known) return known
  const match = /\.([a-z0-9]{2,6})$/i.exec(String(originalName || ''))
  if (match) {
    const fromName = '.' + match[1].toLowerCase()
    if (Object.values(MIME_EXTENSIONS).includes(fromName)) return fromName
  }
  return '.img'
}

export function safeImageName(rawName, extension) {
  let name = String(rawName || '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .trim()
    .replace(/^\.+/g, '')
    .replace(/[. ]+$/g, '')
  if (!name) name = 'image'
  name = Array.from(name).slice(0, 80).join('')
  const wanted = extension.toLowerCase()
  if (!name.toLowerCase().endsWith(wanted)) {
    const existing = /\.[a-z0-9]{2,6}$/i.exec(name)
    if (existing && Object.values(MIME_EXTENSIONS).includes(existing[0].toLowerCase())) {
      name = name.slice(0, -existing[0].length)
    }
    name += extension
  }
  return name || 'image' + extension
}

function explorerTarget(windowsPath) {
  const href = pathToFileURL(windowsPath, { windows: true }).href
  return href
    .replace(/(?:%[89A-F][0-9A-F])+/gi, escaped => decodeURIComponent(escaped))
    .replaceAll(',', '%2C')
    .replaceAll('=', '%3D')
}

function runCommand(command, args) {
  return new Promise((resolve, reject) => {
    let child
    try {
      child = spawn(command, args, { stdio: 'ignore', windowsHide: true })
    } catch (error) {
      reject(error)
      return
    }
    let settled = false
    child.once('error', (error) => {
      if (settled) return
      settled = true
      reject(error)
    })
    child.once('exit', (code) => {
      if (settled) return
      settled = true
      if (code === 0 || (process.platform === 'win32' && command === 'explorer.exe' && code === 1)) resolve()
      else reject(new Error('native image opener exited with code ' + String(code)))
    })
  })
}

async function openWithNativeApp(filePath) {
  if (process.platform === 'win32') return runCommand('explorer.exe', [explorerTarget(filePath)])
  if (process.platform === 'darwin') return runCommand('open', [filePath])
  if (process.platform === 'linux') return runCommand('xdg-open', [filePath])
  throw new Error('opening files with the system default app is unsupported on ' + process.platform)
}

async function pruneOldTemporaryImages() {
  try {
    const entries = await readdir(TEMP_ROOT, { withFileTypes: true })
    const cutoff = Date.now() - 24 * 60 * 60 * 1000
    for (const entry of entries.slice(0, 40)) {
      if (!entry.isDirectory()) continue
      const fullPath = path.join(TEMP_ROOT, entry.name)
      const info = await stat(fullPath)
      if (info.mtimeMs < cutoff) await rm(fullPath, { recursive: true, force: true })
    }
  } catch { /* ignore cleanup failures */ }
}

async function handleOpenRequest(req, res) {
  if (req.method !== 'POST') {
    json(res, 405, { error: 'method not allowed' }, { Allow: 'POST' })
    return
  }
  let tempDir = null
  try {
    const mediaType = normalizeMediaType(req.headers['content-type'] || req.headers['x-image-type'])
    if (!mediaType.startsWith('image/')) {
      json(res, 415, { error: 'only image content is allowed' })
      return
    }
    let originalName = 'image'
    const rawName = req.headers['x-image-name']
    if (typeof rawName === 'string' && rawName) {
      try { originalName = decodeURIComponent(rawName) } catch { originalName = 'image' }
    }
    const data = await readBody(req)
    const extension = extensionFor(mediaType, originalName)
    const fileName = safeImageName(originalName, extension)
    tempDir = path.join(TEMP_ROOT, Date.now().toString(36) + '-' + randomUUID().slice(0, 8))
    await mkdir(tempDir, { recursive: true })
    const filePath = path.join(tempDir, fileName)
    await writeFile(filePath, data, { flag: 'wx' })
    try {
      await openWithNativeApp(filePath)
    } catch (error) {
      await rm(tempDir, { recursive: true, force: true }).catch(() => {})
      tempDir = null
      throw error
    }
    json(res, 200, { ok: true })
    void pruneOldTemporaryImages()
  } catch (error) {
    if (tempDir) await rm(tempDir, { recursive: true, force: true }).catch(() => {})
    const status = error && Number.isInteger(error.status) ? error.status : 500
    console.warn('[image-zoom] open with default app failed:', error && error.message ? error.message : error)
    if (!res.headersSent) json(res, status, { error: error && error.code ? error.code : 'failed to open image with default application' })
    else res.end()
  }
}

export function apply(ctx) {
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: ROUTE_PATH,
    auth: 'required',
    handler: handleOpenRequest,
  }), 'image-zoom: open image with default application route')
}
