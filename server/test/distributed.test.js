/**
 * Distributed storage and coordination primitives, against a real MongoDB
 * (MONGO_TEST_URI, default mongodb://127.0.0.1:27017). Skipped when MongoDB is not reachable.
 */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import mongoose from 'mongoose'

process.env.STORAGE_DIR = await fs.mkdtemp(path.join(os.tmpdir(), 'shield-dist-'))
process.env.OBJECT_STORE = 'gridfs'
const uri = `${process.env.MONGO_TEST_URI || 'mongodb://127.0.0.1:27017'}/iot_shieldai_test_${process.pid}`
let up = true
try {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 2000 })
} catch {
  up = false
}
const opts = { skip: up ? false : 'MongoDB not reachable' }

const { putObject, getObject, sha256 } = await import('../src/services/store/objects.js')
const { commitDir, checkout, treeHash, commitPatchedFile, resetPatched } = await import('../src/services/store/trees.js')
const { tryAcquire, release, withLease } = await import('../src/services/coordination.js')
const { Project } = await import('../src/models/index.js')

before(async () => {
  if (up) await mongoose.connection.db.dropDatabase()
})
after(async () => {
  if (up) {
    await mongoose.connection.db.dropDatabase()
    await mongoose.disconnect()
  }
})

test('object store is content addressed and de-duplicates', opts, async () => {
  const a = await putObject('int main(void) { return 0; }\n')
  const b = await putObject(Buffer.from('int main(void) { return 0; }\n'))
  assert.equal(a, b)
  assert.equal(a, sha256(Buffer.from('int main(void) { return 0; }\n')))
  assert.equal((await mongoose.connection.db.collection('objects.files').countDocuments({ filename: a })), 1)
  // read through a cold cache: delete the local copy and fetch from GridFS again
  await fs.rm(path.join(process.env.STORAGE_DIR, 'objects'), { recursive: true, force: true })
  assert.equal((await getObject(a)).toString(), 'int main(void) { return 0; }\n')
})

test('trees: identical content gives identical hash and snapshot', opts, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shield-tree-'))
  await fs.mkdir(path.join(dir, 'src'))
  await fs.writeFile(path.join(dir, 'src', 'a.c'), 'void a(void) {}\n')
  await fs.writeFile(path.join(dir, 'b.h'), '#pragma once\n')
  const tree = await commitDir(dir)
  assert.deepEqual(tree.map((e) => e.path), ['b.h', 'src/a.c'])
  const [s1, s2] = await Promise.all([checkout(tree), checkout(tree)]) // concurrent checkouts share one build
  assert.equal(s1, s2)
  assert.equal(path.basename(s1), treeHash(tree))
  assert.equal(await fs.readFile(path.join(s1, 'src', 'a.c'), 'utf8'), 'void a(void) {}\n')
})

test('compare-and-swap: of two writers on the same base, exactly one wins', opts, async () => {
  const base = await putObject('v0\n')
  const tree = [{ path: 'f.c', sha256: base, size: 3 }, { path: 'g.c', sha256: base, size: 3 }]
  const p = await Project.create({ owner: new mongoose.Types.ObjectId(), name: 'cas', originalTree: tree, patchedTree: tree })
  const results = await Promise.all([commitPatchedFile(p._id, 'f.c', base, 'writer A\n'), commitPatchedFile(p._id, 'f.c', base, 'writer B\n')])
  assert.equal(results.filter((r) => r.ok).length, 1, 'one commit succeeds')
  const lost = results.find((r) => !r.ok)
  const won = results.find((r) => r.ok)
  assert.equal(lost.current, won.sha, 'loser learns the winning content hash and can rebase')
  // a different file of the same project is independent
  assert.equal((await commitPatchedFile(p._id, 'g.c', base, 'other file\n')).ok, true)
  const fresh = await Project.findById(p._id)
  assert.equal(fresh.patchedRev, 2)
  await resetPatched(p._id)
  assert.deepEqual((await Project.findById(p._id)).patchedTree.map((e) => e.sha256), [base, base])
})

test('lease: mutual exclusion, re-entrant for its owner, expires when the holder dies', opts, async () => {
  assert.equal(await tryAcquire('k1', 'node-a', 300), true)
  assert.equal(await tryAcquire('k1', 'node-b', 300), false, 'held by a')
  assert.equal(await tryAcquire('k1', 'node-a', 300), true, 'owner may renew')
  await new Promise((r) => setTimeout(r, 350))
  assert.equal(await tryAcquire('k1', 'node-b', 300), true, 'expired lease can be taken over')
  await release('k1', 'node-b')

  // withLease serialises critical sections across concurrent callers
  let inside = 0
  let maxInside = 0
  await Promise.all(
    Array.from({ length: 4 }, () =>
      withLease('k2', async () => {
        inside++
        maxInside = Math.max(maxInside, inside)
        await new Promise((r) => setTimeout(r, 60))
        inside--
      }, { ttlMs: 5000 }),
    ),
  )
  assert.equal(maxInside, 1)
})

test('lease held by a dead node is taken over without waiting for expiry', opts, async () => {
  const { Node } = await import('../src/models/index.js')
  const deadNode = 'other-host:4242:abcdef'
  await Node.create({ _id: deadNode, role: 'worker', lastSeen: new Date(Date.now() - 60000) })
  assert.equal(await tryAcquire('k3', `${deadNode}:x1`, 600000), true) // a 10-minute lease
  let tookOver = null
  const t0 = Date.now()
  const r = await withLease('k3', async () => 'done', { ttlMs: 5000, onTakeover: (n) => (tookOver = n) })
  assert.equal(r.result, 'done')
  assert.equal(tookOver, deadNode)
  assert.ok(Date.now() - t0 < 3000, 'did not wait for the 10-minute expiry')

  // a live owner is respected
  const liveNode = 'other-host:4243:abcdef'
  await Node.create({ _id: liveNode, role: 'worker', lastSeen: new Date() })
  assert.equal(await tryAcquire('k4', `${liveNode}:x1`, 600000), true)
  const r2 = await withLease('k4', async () => 'ran', { ttlMs: 5000, maxWaitMs: 1500 })
  assert.equal(r2.acquired, false, 'gave up waiting instead of stealing from a live node')
})

test('commit is exactly-once per patch even after other commits change the file', opts, async () => {
  const base = await putObject('orig\n')
  const tree = [{ path: 'm.c', sha256: base, size: 5 }]
  const p = await Project.create({ owner: new mongoose.Types.ObjectId(), name: 'once', originalTree: tree, patchedTree: tree })
  const patchA = new mongoose.Types.ObjectId()
  const first = await commitPatchedFile(p._id, 'm.c', base, 'fix A\n', patchA)
  assert.equal(first.ok, true)
  // another patch lands on top
  assert.equal((await commitPatchedFile(p._id, 'm.c', first.sha, 'fix A + fix B\n', new mongoose.Types.ObjectId())).ok, true)
  // the crashed job is redelivered and retries its commit against its old base
  const again = await commitPatchedFile(p._id, 'm.c', base, 'fix A\n', patchA)
  assert.equal(again.ok, true)
  assert.equal(again.alreadyApplied, true, 'recognised as already applied')
  const fresh = await Project.findById(p._id)
  assert.equal(fresh.patchedRev, 2, 'no third write happened')
  assert.equal((await getObject(fresh.patchedTree[0].sha256)).toString(), 'fix A + fix B\n', 'fix B was not overwritten')
})
