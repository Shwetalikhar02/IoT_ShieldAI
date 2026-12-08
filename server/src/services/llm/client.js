/**
 * LLM client. Supports:
 *  - openai : any OpenAI-compatible /chat/completions endpoint (vLLM, Ollama /v1, HF router, Together, LM Studio...)
 *  - ollama : native Ollama /api/chat
 *  - hf     : Hugging Face Inference API text-generation (POST {inputs, parameters})
 * When LLM_API_URL is empty or the endpoint is down, isConfigured()/health report it and
 * callers fall back to rule-based behaviour.
 */
import { config } from '../../config.js'
import { logger } from '../../utils/logger.js'

const { llm } = config
let lastHealth = { ok: null, checkedAt: 0, error: null }

export const isConfigured = () => Boolean(llm.url)

function endpoint() {
  const base = llm.url.replace(/\/+$/, '')
  if (llm.provider === 'ollama') return base.endsWith('/api/chat') ? base : `${base}/api/chat`
  if (llm.provider === 'hf') return base
  return base.endsWith('/chat/completions') ? base : `${base}/chat/completions`
}

async function post(body, timeoutMs) {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(endpoint(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(llm.key ? { Authorization: `Bearer ${llm.key}` } : {}) },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    })
    const text = await res.text()
    if (!res.ok) throw new Error(`LLM HTTP ${res.status}: ${text.slice(0, 300)}`)
    return JSON.parse(text)
  } finally {
    clearTimeout(t)
  }
}

/** @param {{role:string, content:string}[]} messages */
export async function chat(messages, { maxTokens = llm.maxTokens, temperature = llm.temperature, timeoutMs = llm.timeoutMs } = {}) {
  if (!isConfigured()) throw new Error('LLM not configured (LLM_API_URL is empty)')
  try {
    let out
    if (llm.provider === 'ollama') {
      const j = await post({ model: llm.model, messages, stream: false, options: { temperature, num_predict: maxTokens } }, timeoutMs)
      out = j.message?.content
    } else if (llm.provider === 'hf') {
      const prompt = messages.map((m) => (m.role === 'system' ? `${m.content}\n\n` : m.role === 'user' ? `### Instruction:\n${m.content}\n` : `### Response:\n${m.content}\n`)).join('') + '### Response:\n'
      const j = await post({ inputs: prompt, parameters: { max_new_tokens: maxTokens, temperature: Math.max(temperature, 0.01), return_full_text: false } }, timeoutMs)
      out = Array.isArray(j) ? j[0]?.generated_text : j.generated_text
    } else {
      const j = await post({ model: llm.model, messages, temperature, max_tokens: maxTokens }, timeoutMs)
      out = j.choices?.[0]?.message?.content
    }
    if (!out) throw new Error('LLM returned an empty response')
    lastHealth = { ok: true, checkedAt: Date.now(), error: null }
    return out
  } catch (e) {
    lastHealth = { ok: false, checkedAt: Date.now(), error: e.name === 'AbortError' ? 'timeout' : e.message }
    logger.warn(`LLM call failed: ${lastHealth.error}`)
    throw e
  }
}

/** Cheap availability check (cached 60s) so a dead endpoint does not slow every repair. */
export async function isAvailable() {
  if (!isConfigured()) return false
  if (lastHealth.ok !== null && Date.now() - lastHealth.checkedAt < 60000) return lastHealth.ok
  try {
    await chat([{ role: 'user', content: 'Reply with OK.' }], { maxTokens: 5, timeoutMs: 15000 })
    return true
  } catch {
    return false
  }
}

export function llmStatus() {
  return { configured: isConfigured(), provider: llm.provider, model: llm.model, url: llm.url ? llm.url.replace(/\/\/[^/@]*@/, '//***@') : null, healthy: lastHealth.ok, error: lastHealth.error }
}

/** Pull the first fenced code block (or the raw text) out of a model response. */
export function extractCode(text) {
  const m = text.match(/```(?:c|cpp|c\+\+|h)?\s*\n([\s\S]*?)```/i)
  return (m ? m[1] : text).replace(/\s+$/, '') + '\n'
}

export function extractJson(text) {
  const m = text.match(/```(?:json)?\s*([\s\S]*?)```/) || text.match(/(\{[\s\S]*\}|\[[\s\S]*\])/)
  try {
    return JSON.parse(m ? m[1] : text)
  } catch {
    return null
  }
}
