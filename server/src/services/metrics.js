/** Process-local metrics in Prometheus text format (scrape every node; aggregate in Prometheus). */
const counters = new Map() // name -> Map(labelsKey -> value)
const histos = new Map() // name -> Map(labelsKey -> {buckets:number[], counts:number[], sum, count})
const help = new Map()
const BUCKETS = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300]

const key = (labels = {}) => Object.entries(labels).sort().map(([k, v]) => `${k}="${String(v).replace(/"/g, '\\"')}"`).join(',')

export function inc(name, labels, by = 1, h) {
  if (h) help.set(name, h)
  if (!counters.has(name)) counters.set(name, new Map())
  const m = counters.get(name)
  const k = key(labels)
  m.set(k, (m.get(k) || 0) + by)
}

export function observe(name, labels, seconds, h) {
  if (h) help.set(name, h)
  if (!histos.has(name)) histos.set(name, new Map())
  const m = histos.get(name)
  const k = key(labels)
  if (!m.has(k)) m.set(k, { counts: BUCKETS.map(() => 0), sum: 0, count: 0 })
  const v = m.get(k)
  BUCKETS.forEach((b, i) => seconds <= b && v.counts[i]++)
  v.sum += seconds
  v.count++
}

/** Express middleware: request counter by method/route/status. */
export function httpMetrics(req, res, next) {
  const t0 = process.hrtime.bigint()
  res.on('finish', () => {
    const route = req.route?.path ? `${req.baseUrl}${req.route.path}` : req.baseUrl || 'other'
    inc('shield_http_requests_total', { method: req.method, route, status: res.statusCode }, 1, 'HTTP requests')
    observe('shield_http_request_seconds', { method: req.method, route }, Number(process.hrtime.bigint() - t0) / 1e9, 'HTTP latency')
  })
  next()
}

export function render(gauges = []) {
  const out = []
  for (const [name, m] of counters) {
    out.push(`# HELP ${name} ${help.get(name) || name}`, `# TYPE ${name} counter`)
    for (const [k, v] of m) out.push(`${name}{${k}} ${v}`)
  }
  for (const [name, m] of histos) {
    out.push(`# HELP ${name} ${help.get(name) || name}`, `# TYPE ${name} histogram`)
    for (const [k, v] of m) {
      const sep = k ? `${k},` : ''
      BUCKETS.forEach((b, i) => out.push(`${name}_bucket{${sep}le="${b}"} ${v.counts[i]}`))
      out.push(`${name}_bucket{${sep}le="+Inf"} ${v.count}`, `${name}_sum{${k}} ${v.sum}`, `${name}_count{${k}} ${v.count}`)
    }
  }
  for (const g of gauges) {
    out.push(`# HELP ${g.name} ${g.help}`, `# TYPE ${g.name} gauge`)
    for (const s of g.samples) out.push(`${g.name}{${key(s.labels)}} ${s.value}`)
  }
  return `${out.join('\n')}\n`
}
