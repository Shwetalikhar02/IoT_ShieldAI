export const API_URL = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '')
const TOKEN_KEY = 'shieldai.token'

export const getToken = () => localStorage.getItem(TOKEN_KEY)
export const setToken = (t) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY))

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
  let res
  try {
    res = await fetch(`${API_URL}${path}`, { method, headers, body: payload })
  } catch {
    throw new ApiError(0, 'Cannot reach the IoT ShieldAI API. Is the server running?')
  }
  const isJson = (res.headers.get('content-type') || '').includes('json')
  const data = isJson ? await res.json() : await res.text()
  if (res.ok && !isJson && /^\s*</.test(data)) {
    // the static host answered with the SPA shell: no backend is behind this URL
    throw new ApiError(0, API_URL ? `The API at ${API_URL} did not return JSON.` : 'No API configured for this deployment. Set VITE_API_URL to the backend URL and redeploy.')
  }
  if (!res.ok) {
    if (res.status === 401 && token) {
      setToken(null)
      window.dispatchEvent(new Event('shieldai:logout'))
    }
    throw new ApiError(res.status, (isJson && data.error) || `Request failed (${res.status})`)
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
export const downloadUrl = (path) => `${API_URL}${path}${path.includes('?') ? '&' : '?'}token=${encodeURIComponent(getToken() || '')}`
