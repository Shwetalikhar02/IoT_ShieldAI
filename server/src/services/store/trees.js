/**
 * Versioned file trees. A tree is a sorted list of {path, sha256, size}; its identity is the hash of
 * that list (like a git tree). Trees are immutable values stored on the Project document, contents
 * live in the object store, and any node can materialise any tree into a local snapshot directory.
 *
 * Snapshots are content-addressed too (storage/snapshots/<treeHash>), built in a temp dir and renamed
 * into place, so concurrent jobs on one node never see a half-written tree and never mutate one
 * another's inputs: a new patched version is a new tree, therefore a new directory.
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import AdmZip from 'adm-zip'
import { config } from '../../config.js'
import { Project } from '../../models/index.js'
import { putObject, getObject, getText } from './objects.js'
import { walk, safeJoin } from '../storage.js'

import { treeHash } from './treehash.js'
export { treeHash }

const plain = (tree) => (tree || []).map((e) => ({ path: e.path, sha256: e.sha256, size: e.size }))

/** Upload every file under dir; returns the tree. */
export async function commitDir(dir) {
  const tree = []
  for (const rel of await walk(dir)) {
    const buf = await fs.readFile(path.join(dir, rel))
    tree.push({ path: rel, sha256: await putObject(buf), size: buf.length })
  }
  return tree.sort((a, b) => (a.path < b.path ? -1 : 1))
}

const snapshotRoot = () => path.join(config.storageDir, 'snapshots')
const building = new Map()

/** Materialise a tree into a read-only-by-convention local directory and return its path. */
export async function checkout(tree) {
  tree = plain(tree)
  const hash = treeHash(tree)
  const dir = path.join(snapshotRoot(), hash)
  try {
    await fs.access(path.join(dir, '.complete'))
    const t = new Date()
    fs.utimes(dir, t, t).catch(() => {}) // LRU signal for gcSnapshots
    return dir
  } catch {}
  if (!building.has(hash)) {
    building.set(hash, (async () => {
      const tmp = `${dir}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
      await fs.mkdir(tmp, { recursive: true })
      for (const e of tree) {
        const full = safeJoin(tmp, e.path)
        await fs.mkdir(path.dirname(full), { recursive: true })
        await fs.writeFile(full, await getObject(e.sha256))
      }
      await fs.writeFile(path.join(tmp, '.complete'), hash)
      try {
        await fs.rename(tmp, dir)
      } catch {
        // another process on this host finished the same snapshot first: identical content, keep theirs
        await fs.rm(tmp, { recursive: true, force: true })
      }
      return dir
    })().finally(() => building.delete(hash)))
  }
  return building.get(hash)
}

/** Keep at most `keep` snapshots on this node (least recently used are removed). */
export async function gcSnapshots(keep = 64) {
  let names = []
  try {
    names = (await fs.readdir(snapshotRoot())).filter((n) => /^[0-9a-f]{64}$/.test(n))
  } catch {
    return 0
  }
  if (names.length <= keep) return 0
  const withTime = await Promise.all(names.map(async (n) => ({ n, t: (await fs.stat(path.join(snapshotRoot(), n))).mtimeMs })))
  const old = withTime.sort((a, b) => b.t - a.t).slice(keep)
  for (const { n } of old) await fs.rm(path.join(snapshotRoot(), n), { recursive: true, force: true })
  return old.length
}

export const entryOf = (tree, rel) => (tree || []).find((e) => e.path === rel)

export async function readTreeFile(tree, rel) {
  const e = entryOf(tree, rel)
  if (!e) return null
  return getText(e.sha256)
}

export async function zipTree(tree) {
  const zip = new AdmZip()
  for (const e of plain(tree)) zip.addFile(e.path, await getObject(e.sha256))
  return zip.toBuffer()
}

/**
 * Optimistic concurrency control: replace one file of the patched tree only if it still has the
 * content the caller based its change on. Returns {ok, sha, rev} or {ok:false, current} on conflict.
 * Atomic in MongoDB, so it is correct across any number of workers on any number of hosts.
 *
 * With `patchId` the commit is also exactly-once: the same update records the patch in
 * appliedPatches and refuses to apply a patch that is already recorded, so a job redelivered after
 * a crash can tell that its commit landed even if other patches changed the file afterwards.
 */
export async function commitPatchedFile(projectId, rel, baseSha, content, patchId) {
  const buf = Buffer.from(content)
  const sha = await putObject(buf)
  const filter = { _id: projectId, patchedTree: { $elemMatch: { path: rel, sha256: baseSha } } }
  const update = { $set: { 'patchedTree.$.sha256': sha, 'patchedTree.$.size': buf.length }, $inc: { patchedRev: 1 } }
  if (patchId) {
    filter.appliedPatches = { $ne: patchId }
    update.$addToSet = { appliedPatches: patchId }
  }
  const r = await Project.findOneAndUpdate(filter, update, { returnDocument: 'after', projection: { patchedRev: 1 } })
  if (r) return { ok: true, sha, rev: r.patchedRev }
  const p = await Project.findById(projectId, { patchedTree: 1, appliedPatches: 1 })
  if (patchId && p?.appliedPatches?.some((id) => String(id) === String(patchId))) return { ok: true, sha, alreadyApplied: true }
  return { ok: false, current: entryOf(p?.patchedTree, rel)?.sha256 || null }
}

export const isApplied = (project, patchId) => (project.appliedPatches || []).some((id) => String(id) === String(patchId))

/** Start a new repair session: patched := original (one atomic write). */
export async function resetPatched(projectId) {
  const p = await Project.findById(projectId, { originalTree: 1 })
  await Project.updateOne({ _id: projectId }, { $set: { patchedTree: plain(p.originalTree), appliedPatches: [] }, $inc: { patchedRev: 1 } })
}

/** Projects created before the object store existed kept their files on local disk: import them once. */
export async function migrateLegacyProjects(legacyDir) {
  const legacy = await Project.find({ $or: [{ originalTree: { $exists: false } }, { originalTree: { $size: 0 } }] })
  let n = 0
  for (const p of legacy) {
    const base = path.join(legacyDir, String(p._id))
    try {
      await fs.access(path.join(base, 'original'))
    } catch {
      continue
    }
    const originalTree = await commitDir(path.join(base, 'original'))
    let patchedTree = originalTree
    try {
      await fs.access(path.join(base, 'patched'))
      patchedTree = await commitDir(path.join(base, 'patched'))
    } catch {}
    await Project.updateOne({ _id: p._id }, { $set: { originalTree, patchedTree } })
    n++
  }
  return n
}
