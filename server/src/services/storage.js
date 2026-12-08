import fs from 'node:fs/promises'
import fss from 'node:fs'
import path from 'node:path'
import AdmZip from 'adm-zip'
import { config } from '../config.js'
import { HttpError } from '../utils/http.js'

export const SOURCE_EXT = new Set(['.c', '.h', '.cpp', '.cc', '.cxx', '.hpp', '.hh', '.hxx', '.ino'])
const EXTRA_FILES = new Set(['shieldai.json', 'makefile', 'cmakelists.txt', 'readme.md'])
const MAX_FILE_BYTES = 2 * 1024 * 1024

export const projectDir = (id) => path.join(config.storageDir, 'projects', String(id))
export const originalDir = (id) => path.join(projectDir(id), 'original')
export const patchedDir = (id) => path.join(projectDir(id), 'patched')
export const workRoot = (id) => path.join(projectDir(id), 'work')

export function languageOf(p) {
  const ext = path.extname(p).toLowerCase()
  if (['.cpp', '.cc', '.cxx', '.hpp', '.hh', '.hxx', '.ino'].includes(ext)) return 'cpp'
  if (['.c', '.h'].includes(ext)) return 'c'
  if (ext === '.json') return 'json'
  if (ext === '.md') return 'markdown'
  return 'text'
}

function isWanted(rel) {
  const base = path.basename(rel).toLowerCase()
  if (base.startsWith('.')) return false
  const ext = path.extname(base)
  if (SOURCE_EXT.has(ext) || EXTRA_FILES.has(base)) return true
  // test vectors / fuzz seeds
  return /(^|\/)(tests?|seeds?|corpus)\//i.test(rel) && /\.(txt|in|bin|seed|json)$/i.test(base)
}

/** Resolve a user-supplied relative path safely inside root (prevents zip-slip / traversal). */
export function safeJoin(root, rel) {
  const clean = String(rel).replace(/\\/g, '/').replace(/^\/+/, '')
  const full = path.resolve(root, clean)
  if (full !== root && !full.startsWith(root + path.sep)) throw new HttpError(400, `Illegal path: ${rel}`)
  return full
}

export async function writeFiles(root, files) {
  let count = 0
  for (const { path: rel, content } of files) {
    if (!isWanted(rel)) continue
    const buf = Buffer.isBuffer(content) ? content : Buffer.from(content)
    if (buf.length > MAX_FILE_BYTES) continue
    const full = safeJoin(root, rel)
    await fs.mkdir(path.dirname(full), { recursive: true })
    await fs.writeFile(full, buf)
    count++
  }
  return count
}

/** Extract a zip buffer, stripping a single common top-level folder (GitHub archives). */
export function zipEntries(buffer) {
  let zip
  try {
    zip = new AdmZip(buffer)
  } catch {
    throw new HttpError(400, 'Uploaded file is not a valid zip archive')
  }
  const entries = zip.getEntries().filter((e) => !e.isDirectory && !e.entryName.startsWith('__MACOSX/'))
  const tops = new Set(entries.map((e) => e.entryName.split('/')[0]))
  const strip = tops.size === 1 && entries.every((e) => e.entryName.includes('/'))
  return entries.map((e) => ({
    path: strip ? e.entryName.split('/').slice(1).join('/') : e.entryName,
    content: e.getData(),
  }))
}

export async function walk(root, rel = '') {
  const out = []
  let dirents = []
  try {
    dirents = await fs.readdir(path.join(root, rel), { withFileTypes: true })
  } catch {
    return out
  }
  for (const d of dirents) {
    const r = rel ? `${rel}/${d.name}` : d.name
    if (d.isDirectory()) out.push(...(await walk(root, r)))
    else out.push(r)
  }
  return out.sort()
}

export async function describeFiles(root) {
  const files = []
  for (const rel of await walk(root)) {
    const full = path.join(root, rel)
    const stat = await fs.stat(full)
    const isSource = SOURCE_EXT.has(path.extname(rel).toLowerCase())
    let loc = 0
    if (isSource) {
      const txt = await fs.readFile(full, 'utf8')
      loc = txt.split('\n').filter((l) => l.trim() && !/^\s*(\/\/|\*|\/\*)/.test(l)).length
    }
    files.push({ path: rel, size: stat.size, loc, language: languageOf(rel) })
  }
  return files
}

export const sourceFiles = (files) => files.filter((f) => SOURCE_EXT.has(path.extname(f.path).toLowerCase()))

export async function copyDir(src, dst) {
  await fs.rm(dst, { recursive: true, force: true })
  await fs.mkdir(path.dirname(dst), { recursive: true })
  await fs.cp(src, dst, { recursive: true })
}

export async function readText(root, rel) {
  return fs.readFile(safeJoin(root, rel), 'utf8')
}

export async function writeText(root, rel, content) {
  const full = safeJoin(root, rel)
  await fs.mkdir(path.dirname(full), { recursive: true })
  await fs.writeFile(full, content)
}

export async function zipDir(root) {
  const zip = new AdmZip()
  for (const rel of await walk(root)) zip.addFile(rel, fss.readFileSync(path.join(root, rel)))
  return zip.toBuffer()
}

export async function makeWorkspace(projectId, label) {
  const dir = path.join(workRoot(projectId), `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`)
  await fs.mkdir(dir, { recursive: true })
  return dir
}

export async function removeDir(dir) {
  await fs.rm(dir, { recursive: true, force: true }).catch(() => {})
}

export async function loadManifest(root) {
  try {
    return JSON.parse(await fs.readFile(path.join(root, 'shieldai.json'), 'utf8'))
  } catch {
    return null
  }
}
