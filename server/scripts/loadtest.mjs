/**
 * Load / chaos test against a running cluster.
 *   PROJECTS=6 node scripts/loadtest.mjs            N copies of the demo firmware: scan + Fix All, all at once
 *   CHAOS=1 PROJECTS=3 node scripts/loadtest.mjs    additionally SIGKILLs one busy worker mid-run (local nodes only)
 * Reports wall time, repair throughput, per-node job distribution, and checks every finding ends in a final state.
 */
const API = process.env.API_URL || 'http://localhost:4000'
const N = Number(process.env.PROJECTS || 4)
const CHAOS = process.env.CHAOS === '1'
let token
const req = async (method, url, body) => {
  const res = await fetch(`${API}${url}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  const data = (res.headers.get('content-type') || '').includes('json') ? await res.json() : await res.text()
  if (!res.ok) throw new Error(`${method} ${url} -> ${res.status} ${JSON.stringify(data)}`)
  return data
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const nodeStats = async () => Object.fromEntries((await req('GET', '/api/cluster')).nodes.filter((n) => n.alive).map((n) => [n.id, n]))

token = (await req('POST', '/api/auth/login', { email: 'dev@shieldai.dev', password: 'Dev@12345' })).token
const before = await nodeStats()
const workers = Object.values(before).filter((n) => n.consumes?.length)
console.log(`cluster: ${workers.length} consuming node(s): ${workers.map((w) => `${w.role}(scan x${w.queues.scan.concurrency}, repair x${w.queues.repair.concurrency})`).join(', ')}`)

const projects = []
for (let i = 0; i < N; i++) projects.push((await req('POST', '/api/projects', { sample: 'mqtt-gateway', name: `loadtest-${Date.now()}-${i}` })).project)
const t0 = Date.now()

// scan everything at once
const scans = await Promise.all(projects.map((p) => req('POST', `/api/projects/${p._id}/scan`).then((r) => r.scan)))
for (;;) {
  const st = await Promise.all(scans.map((s) => req('GET', `/api/scans/${s._id}`).then((r) => r.scan.status)))
  if (st.every((x) => ['completed', 'failed'].includes(x))) break
  await sleep(500)
}
const tScan = Date.now() - t0
await Promise.all(scans.map((s) => req('POST', `/api/scans/${s._id}/repair-all`)))

let killed = null
let all = []
for (;;) {
  all = (await Promise.all(scans.map((s) => req('GET', `/api/scans/${s._id}/findings`)))).flatMap((r) => r.findings)
  if (CHAOS && !killed && Date.now() - t0 - tScan > 4000) {
    const busy = Object.values(await nodeStats()).filter((n) => n.role === 'worker' && n.activeJobs?.some((j) => j.queue === 'repair'))
    if (busy.length > 1) {
      killed = busy[0]
      process.kill(killed.pid, 'SIGKILL')
      console.log(`CHAOS: SIGKILL worker ${killed.id} while it was running: ${killed.activeJobs.map((j) => j.label).join('; ')}`)
    }
  }
  if (!all.some((f) => ['fixing', 'open'].includes(f.status))) break
  await sleep(1000)
}
const total = Date.now() - t0
const fixed = all.filter((f) => f.status === 'fixed').length
const after = await nodeStats()

console.log(`\nprojects: ${N}   findings: ${all.length}   fixed+verified: ${fixed}   manual review: ${all.filter((f) => f.status === 'manual_review').length}`)
console.log(`scan phase: ${(tScan / 1000).toFixed(1)} s   total: ${(total / 1000).toFixed(1)} s   repair throughput: ${(all.length / ((total - tScan) / 60000)).toFixed(1)} findings/min`)
console.log('per-node repairs completed during run:')
for (const [id, n] of Object.entries(after)) {
  const d = (n.queues?.repair?.completed || 0) - (before[id]?.queues?.repair?.completed || 0)
  if (n.consumes?.length) console.log(`  ${n.role.padEnd(6)} ${id.padEnd(22)} ${d}`)
}
if (killed) console.log(`  (killed ${killed.id}: its in-flight jobs were redelivered by BullMQ after the lock expired)`)

for (const p of projects) await req('DELETE', `/api/projects/${p._id}`).catch(() => {})
if (fixed !== all.length) {
  console.error(`FAIL: ${all.length - fixed} finding(s) not fixed`)
  process.exit(1)
}
console.log('PASS: every finding fixed and verified')
