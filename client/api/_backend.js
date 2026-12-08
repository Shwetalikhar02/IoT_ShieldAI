/**
 * Vercel serverless functions for the static frontend. The real API (scanner, sandbox, workers) runs
 * elsewhere (Render / Docker). These functions make the frontend deployment self-describing:
 *   GET /api/config   -> { backendUrl } from the BACKEND_URL (or VITE_API_URL) environment variable
 *   /api/*            -> forwarded to BACKEND_URL when set; otherwise a JSON 503 that explains what is
 *                        missing. A static host never answers /api with an HTML page or 405 again.
 * Files starting with "_" are not deployed as functions; config.js and [...path].js import this one.
 */
const normalize = (u) => String(u || '').trim().replace(/\/+$/, '').replace(/\/api$/i, '')
export const backendUrl = () => normalize(process.env.BACKEND_URL || process.env.VITE_API_URL)

const json = (res, status, body) => {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(body))
}

export function configHandler(req, res) {
  const b = backendUrl()
  json(res, 200, {
    backendUrl: b || null,
    configured: Boolean(b),
    hint: b ? undefined : 'Set BACKEND_URL to your IoT ShieldAI API (e.g. https://iot-shieldai-api.onrender.com) in the hosting project settings and redeploy.',
  })
}

async function readBody(req) {
  if (['GET', 'HEAD'].includes(req.method)) return undefined
  const chunks = []
  for await (const c of req) chunks.push(typeof c === 'string' ? Buffer.from(c) : c)
  return chunks.length ? Buffer.concat(chunks) : undefined
}

const PASS_REQ = ['authorization', 'content-type', 'accept']
const PASS_RES = ['content-type', 'content-disposition', 'cache-control']

export async function proxyHandler(req, res) {
  const b = backendUrl()
  if (!b) {
    return json(res, 503, {
      error: `This site has no backend connected, so ${req.method} ${req.url} cannot be served here. Set BACKEND_URL to your IoT ShieldAI API URL in the hosting settings and redeploy, or enter the backend URL under "Server" on the sign-in page.`,
    })
  }
  if (new URL(b).host === req.headers.host) {
    return json(res, 508, { error: `BACKEND_URL points at this frontend (${b}). It must be the API server's URL.` })
  }
  const headers = {}
  for (const h of PASS_REQ) if (req.headers[h]) headers[h] = req.headers[h]
  let upstream
  try {
    upstream = await fetch(`${b}${req.url}`, { method: req.method, headers, body: await readBody(req), redirect: 'manual' })
  } catch (e) {
    return json(res, 502, { error: `The backend at ${b} is unreachable (${e.message}). It may be starting up (free hosting sleeps when idle); retry in a minute.` })
  }
  res.statusCode = upstream.status
  for (const h of PASS_RES) {
    const v = upstream.headers.get(h)
    if (v) res.setHeader(h, v)
  }
  res.setHeader('X-ShieldAI-Proxy', '1')
  res.end(Buffer.from(await upstream.arrayBuffer()))
}
