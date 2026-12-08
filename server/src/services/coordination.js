/**
 * Cross-node coordination primitives built on MongoDB (available in every deployment mode).
 *
 * Lease: a lock with an expiry. Acquire is a single atomic upsert: it succeeds when the lease is
 * free, expired, or already ours; otherwise the insert collides on _id (E11000) and we back off.
 * A holder renews it while working; if the holder dies the lease simply expires.
 * Leases avoid duplicate work; correctness does not depend on them, because the write they guard
 * is also fenced by compare-and-swap (see commitPatchedFile).
 */
import os from 'node:os'
import crypto from 'node:crypto'
import { Lease, Node } from '../models/index.js'

export const NODE_ID = `${os.hostname()}:${process.pid}:${crypto.randomBytes(3).toString('hex')}`
/** A node that has not heartbeated for this long is presumed dead (heartbeat interval is 5 s). */
export const ALIVE_MS = 15000
const nodeOf = (owner) => owner.split(':').slice(0, 3).join(':')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export async function tryAcquire(key, owner, ttlMs) {
  const now = new Date()
  try {
    await Lease.updateOne(
      { _id: key, $or: [{ expiresAt: { $lte: now } }, { owner }] },
      { $set: { owner, expiresAt: new Date(now.getTime() + ttlMs) } },
      { upsert: true },
    )
    return true
  } catch (e) {
    if (e?.code === 11000) return false
    throw e
  }
}

/**
 * Failure detector: is the process that holds this lease gone? A node is dead when its heartbeat is
 * stale, or when its registry entry was removed (clean shutdown or TTL) and it is not this process.
 */
async function ownerDead(owner) {
  const id = nodeOf(owner)
  if (id === NODE_ID) return false
  const n = await Node.findById(id, { lastSeen: 1 }).lean()
  return !n || Date.now() - new Date(n.lastSeen).getTime() > ALIVE_MS
}

/** Take over a lease from a dead owner. Conditional on the owner, so two takers cannot both win. */
async function steal(key, deadOwner, owner, ttlMs) {
  const r = await Lease.updateOne({ _id: key, owner: deadOwner }, { $set: { owner, expiresAt: new Date(Date.now() + ttlMs) } })
  return r.modifiedCount === 1
}

export async function release(key, owner) {
  await Lease.deleteOne({ _id: key, owner }).catch(() => {})
}

/**
 * Hold a lease for the duration of fn(). Waits (jittered exponential backoff) up to maxWaitMs, then
 * proceeds without it rather than stalling forever; callers stay correct through CAS.
 * @returns {Promise<{result:any, waitedMs:number, acquired:boolean}>}
 */
export async function withLease(key, fn, { ttlMs = 120000, maxWaitMs = 15 * 60000, onWait, onTakeover } = {}) {
  const owner = `${NODE_ID}:${crypto.randomBytes(3).toString('hex')}`
  const t0 = Date.now()
  let delay = 250
  let acquired = await tryAcquire(key, owner, ttlMs)
  while (!acquired && Date.now() - t0 < maxWaitMs) {
    onWait?.(Date.now() - t0)
    await sleep(delay + Math.random() * delay)
    delay = Math.min(delay * 2, 5000)
    acquired = await tryAcquire(key, owner, ttlMs)
    if (!acquired) {
      const held = await Lease.findById(key, { owner: 1 }).lean()
      if (held && (await ownerDead(held.owner)) && (await steal(key, held.owner, owner, ttlMs))) {
        onTakeover?.(nodeOf(held.owner))
        acquired = true
      }
    }
  }
  const waitedMs = Date.now() - t0
  const renew = acquired ? setInterval(() => tryAcquire(key, owner, ttlMs).catch(() => {}), ttlMs / 3) : null
  try {
    return { result: await fn(), waitedMs, acquired }
  } finally {
    if (renew) clearInterval(renew)
    if (acquired) await release(key, owner)
  }
}
