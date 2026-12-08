/**
 * End-to-end smoke test of the demo flow against a running API:
 * login -> demo project -> scan -> Fix All -> verification -> explanation -> score -> report -> OTA.
 * Usage: API_URL=http://localhost:4000 node scripts/smoke.mjs
 */
import { io } from 'socket.io-client'

const API = process.env.API_URL || 'http://localhost:4000'
let token
const req = async (method, url, body) => {
  const res = await fetch(`${API}${url}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  const ct = res.headers.get('content-type') || ''
  const data = ct.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer())
  if (!res.ok) throw new Error(`${method} ${url} -> ${res.status} ${JSON.stringify(data)}`)
  return data
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const assert = (c, m) => {
  if (!c) throw new Error(`ASSERT: ${m}`)
  console.log(`  ok - ${m}`)
}

const { token: t } = await req('POST', '/api/auth/login', { email: 'dev@shieldai.dev', password: 'Dev@12345' })
token = t
assert(token, 'developer login')

const viewer = await req('POST', '/api/auth/login', { email: 'viewer@shieldai.dev', password: 'Viewer@12345' })
const vr = await fetch(`${API}/api/projects`, { method: 'POST', headers: { Authorization: `Bearer ${viewer.token}` } })
assert(vr.status === 403, 'viewer cannot create projects (RBAC)')

const { projects } = await req('GET', '/api/projects')
let project = projects.find((p) => p.source === 'sample')
assert(project, 'seeded demo project exists')
const pid = project._id

const socket = io(API, { auth: { token } })
const events = { 'scan:progress': 0, 'repair:progress': 0, 'verify:step': 0, 'deploy:status': 0 }
for (const e of Object.keys(events)) socket.on(e, () => events[e]++)
await new Promise((r) => socket.on('connect', r))
socket.emit('join', { projectId: pid })

const { scan } = await req('POST', `/api/projects/${pid}/scan`)
let s
for (let i = 0; i < 120; i++) {
  s = (await req('GET', `/api/scans/${scan._id}`)).scan
  if (['completed', 'failed'].includes(s.status)) break
  await sleep(500)
}
assert(s.status === 'completed', `scan completed (tools: ${s.tools.map((x) => `${x.name}${x.available ? '' : '(missing)'}`).join(', ')})`)
const { findings } = await req('GET', `/api/scans/${scan._id}/findings`)
assert(findings.length >= 6, `${findings.length} findings, score before ${s.scoreBefore}`)

await req('POST', `/api/scans/${scan._id}/repair-all`)
let fs_
for (let i = 0; i < 400; i++) {
  fs_ = (await req('GET', `/api/scans/${scan._id}/findings`)).findings
  if (!fs_.some((f) => f.status === 'fixing')) break
  await sleep(1000)
}
for (const f of fs_) console.log(`    ${f.status.padEnd(14)} ${f.cwe} ${f.file}:${f.line} ${f.patch?.strategy || ''} ${f.patch?.ruleId || ''}`)
const fixed = fs_.filter((f) => f.status === 'fixed')
assert(fixed.length >= 6, `${fixed.length}/${fs_.length} findings fixed and verified`)

const pt = fixed[0].patch._id
const { verification } = await req('GET', `/api/patches/${pt}/verification`)
assert(['compile', 'sanitizer', 'staticRescan', 'functional', 'performance'].every((k) => ['pass', 'warn'].includes(verification[k].status)), 'first patch passed all 5 verification checks')
const { explanation } = await req('GET', `/api/patches/${pt}/explanation`)
assert(explanation?.summary && explanation?.whyItWorks, `explanation generated (${explanation.source})`)

project = (await req('GET', `/api/projects/${pid}`)).project
assert(project.scoreAfter > project.scoreBefore, `security score ${project.scoreBefore} -> ${project.scoreAfter}`)

const pdf = await req('GET', `/api/projects/${pid}/report`)
assert(pdf.slice(0, 4).toString() === '%PDF', `PDF report (${pdf.length} bytes)`)
const zip = await req('GET', `/api/projects/${pid}/download`)
assert(zip.slice(0, 2).toString() === 'PK', `patched source zip (${zip.length} bytes)`)

await req('POST', '/api/devices/reset')
const { devices } = await req('GET', '/api/devices')
await req('POST', '/api/deployments', { patchId: pt, deviceIds: devices.map((d) => d._id) })
let deps
for (let i = 0; i < 60; i++) {
  deps = (await req('GET', '/api/deployments')).deployments.slice(0, devices.length)
  if (deps.every((d) => ['updated', 'failed'].includes(d.status))) break
  await sleep(500)
}
assert(deps.every((d) => d.status === 'updated'), `OTA delivered to ${deps.length} devices (${deps[0].fromVersion} -> ${deps[0].toVersion})`)
assert(Object.values(events).every((n) => n > 0), `socket events received ${JSON.stringify(events)}`)
socket.close()
console.log('SMOKE TEST PASSED')
process.exit(0)
