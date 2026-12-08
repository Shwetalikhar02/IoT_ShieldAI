const TOKEN_KEY = 'shieldai.token'
const API_KEY = 'shieldai.apiUrl'

/**
 * Normalise a backend address: adds https:// when missing, drops trailing slashes and a trailing /api
 * (all routes already start with /api, so "https://x.onrender.com/api" would otherwise become /api/api/...).
 */
export function normalizeApiUrl(u) {
  let s = String(u || '').trim()
  if (!s) return ''
  if (!/^https?:\/\//i.test(s)) s = `${/^(localhost|127\.)/.test(s) ? 'http' : 'https'}://${s}`
  return s.replace(/\/+$/, '').replace(/\/api$/i, '')
}

const BUILD_API_URL = normalizeApiUrl(import.meta.env.VITE_API_URL)

/**
 * Backend address discovered at runtime from the hosting platform (Vercel function /api/config, which
 * reads BACKEND_URL). Used only when neither the sign-in page nor the build set an address.
 */
let RUNTIME_API_URL = ''
let discovery = null
export function discoverApiUrl() {
  if (!discovery) {
    discovery = (async () => {
      if (BUILD_API_URL || storedApiUrl()) return
      try {
        const res = await fetch('/api/config', { headers: { Accept: 'application/json' } })
        if (!(res.headers.get('content-type') || '').includes('json')) return
        const cfg = await res.json()
        const u = normalizeApiUrl(cfg?.backendUrl)
        if (u && u !== window.location.origin) RUNTIME_API_URL = u
      } catch {
        /* not on a host with the config function: same-origin API (dev proxy, single container) */
      }
    })()
  }
  return discovery
}
const storedApiUrl = () => {
  try {
    return normalizeApiUrl(localStorage.getItem(API_KEY))
  } catch {
    return ''
  }
}

/** Backend base URL: sign-in page override > build-time VITE_API_URL > runtime BACKEND_URL. '' = same origin. */
export const getApiUrl = () => storedApiUrl() || BUILD_API_URL || RUNTIME_API_URL
export const buildApiUrl = () => BUILD_API_URL || RUNTIME_API_URL
export const setApiUrl = (u) => {
  const n = normalizeApiUrl(u)
  if (n && n !== buildApiUrl()) localStorage.setItem(API_KEY, n)
  else localStorage.removeItem(API_KEY)
  window.dispatchEvent(new Event('shieldai:api-changed'))
  return n
}
const describeBase = (base) => base || window.location.origin

export const getToken = () => localStorage.getItem(TOKEN_KEY)
export const setToken = (t) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY))

function notTheApi(method, path, status) {
  const base = getApiUrl()
  const where = `${method} ${base || window.location.origin}${path}`
  const what = status === 405 ? '405 Method Not Allowed' : status === 404 ? '404 Not Found' : `status ${status}`
  return new ApiError(
    status || 0,
    base
      ? `${where} returned ${what} from a server that is not the IoT ShieldAI API. The backend address is wrong: fix it under "Server" below.`
      : `${where} returned ${what}: this site has no backend connected (the web host answered instead). Enter your backend URL under "Server" below, or set BACKEND_URL in the hosting settings.`,
  )
}

export class ApiError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

async function request(method, path, body, { form } = {}) {
  const headers = {}
  const token = getToken()
  if (token) headers.Authorization = `Bearer ${token}`
  let payload
  if (form) payload = body
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    payload = JSON.stringify(body)
  }
  await discoverApiUrl()
  let res
  try {
    res = await fetch(`${getApiUrl()}${path}`, { method, headers, body: payload })
  } catch {
    throw new ApiError(0, `Cannot reach the IoT ShieldAI server at ${describeBase(getApiUrl())}. It may be starting up (free hosting sleeps when idle; wait a minute and retry) or the address is wrong.`)
  }
  const isJson = (res.headers.get('content-type') || '').includes('json')
  const data = isJson ? await res.json().catch(() => null) : await res.text()
  // Every IoT ShieldAI API response is JSON, and every API error carries {"error": "<message>"}.
  // Anything else (HTML, plain text, 405 Method Not Allowed, a JSON error of another shape) came from
  // a different server: usually the static host because the backend address is missing or wrong.
  const fromApi = isJson && data !== null && (res.ok || typeof data.error === 'string')
  if (!fromApi) throw notTheApi(method, path, res.status)
  if (!res.ok) {
    if (res.status === 401 && token) {
      setToken(null)
      window.dispatchEvent(new Event('shieldai:logout'))
    }
    throw new ApiError(res.status, data.error)
  }
  return data
}

export const api = {
  get: (p) => request('GET', p),
  post: (p, b) => request('POST', p, b ?? {}),
  patch: (p, b) => request('PATCH', p, b),
  del: (p) => request('DELETE', p),
  upload: (p, formData) => request('POST', p, formData, { form: true }),
}

/** URL for browser downloads (token in query because <a href> cannot send headers). */
export const downloadUrl = (path) => `${getApiUrl()}${path}${path.includes('?') ? '&' : '?'}token=${encodeURIComponent(getToken() || '')}`

/** Probe a backend address. Returns {ok, status, message, health?}. */
export async function checkApi(base = getApiUrl()) {
  const url = `${normalizeApiUrl(base)}/api/health`
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 70000)
  try {
    const res = await fetch(url, { signal: ctrl.signal })
    const isJson = (res.headers.get('content-type') || '').includes('json')
    const body = isJson ? await res.json().catch(() => null) : null
    if (res.ok && body?.ok) return { ok: true, status: 'online', message: body.db ? 'Connected' : 'API up, database not connected', health: body }
    if (isJson && body && 'db' in body) return { ok: false, status: 'degraded', message: 'API up, database not connected (check MONGO_URI)', health: body }
    if (!normalizeApiUrl(base)) return { ok: false, status: 'wrong', message: 'This site has no backend configured. Enter the URL of your IoT ShieldAI server (e.g. your Render service).' }
    return { ok: false, status: 'wrong', message: `${url} answered ${res.status} but is not the IoT ShieldAI API. Check the address (it should be the server's base URL).` }
  } catch (e) {
    return { ok: false, status: 'offline', message: e.name === 'AbortError' ? 'No answer within 70 s' : `Unreachable (${url})` }
  } finally {
    clearTimeout(timer)
  }
}
