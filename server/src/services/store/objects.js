/**
 * Content-addressed object store. Every file version is stored once under the SHA-256 of its bytes,
 * so identical files across projects, scans and patch attempts are de-duplicated and immutable.
 *
 * Backends (OBJECT_STORE):
 *   gridfs - MongoDB GridFS bucket "objects": shared by every API/worker node, no shared disk needed (default)
 *   fs     - local directory; single-node deployments only
 * Both backends sit behind a local read-through cache (objects are immutable, so the cache never goes stale).
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import mongoose from 'mongoose'
import { config } from '../../config.js'

export const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex')
const cacheDir = () => path.join(config.storageDir, 'objects')
const cachePath = (sha) => path.join(cacheDir(), sha.slice(0, 2), sha.slice(2))
const SHA_RE = /^[0-9a-f]{64}$/

const stats = { puts: 0, dedupedPuts: 0, gets: 0, cacheHits: 0, bytesWritten: 0 }
export const objectStats = () => ({ backend: backendName(), ...stats })

async function writeAtomic(file, buf) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
  await fs.writeFile(tmp, buf)
  await fs.rename(tmp, file) // atomic on POSIX: readers see the whole object or nothing
}

async function readCache(sha) {
  try {
    return await fs.readFile(cachePath(sha))
  } catch {
    return null
  }
}

// ------------------------------------------------------------------ backends
const fsBackend = {
  name: 'fs',
  has: async (sha) => (await readCache(sha)) !== null,
  put: async (sha, buf) => writeAtomic(cachePath(sha), buf),
  get: async () => null, // the cache *is* the store
}

let bucket = null
const gridBucket = () => (bucket ||= new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'objects' }))
const gridfsBackend = {
  name: 'gridfs',
  has: async (sha) => (await gridBucket().find({ filename: sha }, { limit: 1 }).toArray()).length > 0,
  put: (sha, buf) =>
    new Promise((resolve, reject) => {
      const up = gridBucket().openUploadStream(sha, { metadata: { size: buf.length } })
      up.on('error', reject).on('finish', resolve)
      up.end(buf)
    }),
  get: async (sha) => {
    const chunks = []
    for await (const c of gridBucket().openDownloadStreamByName(sha)) chunks.push(c)
    return Buffer.concat(chunks)
  },
}

const backendName = () => (config.objectStore === 'fs' ? 'fs' : 'gridfs')
const backend = () => (backendName() === 'fs' ? fsBackend : gridfsBackend)

// two concurrent puts of the same new object (common: N workers committing the same file) upload once per process
const inflight = new Map()

/** Store bytes; returns their SHA-256. Idempotent. */
export async function putObject(content) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content)
  const sha = sha256(buf)
  stats.puts++
  if (inflight.has(sha)) {
    await inflight.get(sha)
    return sha
  }
  const job = (async () => {
    const b = backend()
    if (await b.has(sha)) {
      stats.dedupedPuts++
    } else {
      await b.put(sha, buf)
      stats.bytesWritten += buf.length
      // GridFS has no unique index on filename: if another node raced us there may be two copies of the
      // same immutable bytes, which is harmless (reads take either) and removed by `dedupeGridfs()`.
    }
    if (b !== fsBackend) await writeAtomic(cachePath(sha), buf)
  })()
  inflight.set(sha, job)
  try {
    await job
  } finally {
    inflight.delete(sha)
  }
  return sha
}

/** Read bytes by SHA-256 (verified on read). */
export async function getObject(sha) {
  if (!SHA_RE.test(sha)) throw new Error(`Invalid object id ${sha}`)
  stats.gets++
  const cached = await readCache(sha)
  if (cached) {
    stats.cacheHits++
    return cached
  }
  const buf = await backend().get(sha)
  if (!buf) throw new Error(`Object ${sha.slice(0, 12)} not found in ${backendName()} store`)
  if (sha256(buf) !== sha) throw new Error(`Object ${sha.slice(0, 12)} is corrupt (hash mismatch)`)
  await writeAtomic(cachePath(sha), buf)
  return buf
}

export const getText = async (sha) => (await getObject(sha)).toString('utf8')

/** Remove duplicate GridFS copies produced by concurrent first writes (keeps the oldest). */
export async function dedupeGridfs() {
  if (backendName() !== 'gridfs') return 0
  const dups = await mongoose.connection.db
    .collection('objects.files')
    .aggregate([{ $group: { _id: '$filename', ids: { $push: '$_id' }, n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }])
    .toArray()
  let removed = 0
  for (const d of dups) for (const id of d.ids.slice(1)) await gridBucket().delete(id).then(() => removed++, () => {})
  return removed
}
