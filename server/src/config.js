import 'dotenv/config'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const SERVER_ROOT = path.resolve(__dirname, '..')
export const REPO_ROOT = path.resolve(SERVER_ROOT, '..')

const env = process.env
const bool = (v, d = false) => (v === undefined || v === '' ? d : ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase()))
const num = (v, d) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? d : Number(v))

export const config = {
  port: num(env.PORT, 4000),
  nodeEnv: env.NODE_ENV || 'development',
  mongoUri: env.MONGO_URI || 'mongodb://127.0.0.1:27017/iot_shieldai',
  jwtSecret: env.JWT_SECRET || 'dev-only-insecure-secret-change-me',
  jwtExpiresIn: env.JWT_EXPIRES_IN || '7d',
  redisUrl: env.REDIS_URL || '',
  // all = API + workers in one process; api = HTTP/Socket.io only; worker = job consumer only (needs Redis)
  role: ['api', 'worker'].includes(env.ROLE) ? env.ROLE : 'all',
  // gridfs = shared object store in MongoDB (multi-node safe); fs = local disk (single node)
  objectStore: env.OBJECT_STORE === 'fs' ? 'fs' : 'gridfs',
  workers: { scan: num(env.SCAN_CONCURRENCY, 2), repair: num(env.REPAIR_CONCURRENCY, 2) },
  // Allowed browser origins (comma separated). Entries may use * wildcards, e.g. https://iot-shield-ai-*.vercel.app
  clientUrl: (env.CLIENT_URL || 'http://localhost:5173,https://iot-shield-ai.vercel.app')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean)
    .map((s) => (s.includes('*') ? new RegExp(`^${s.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[a-z0-9-]+')}$`) : s)),
  storageDir: path.resolve(SERVER_ROOT, env.STORAGE_DIR || 'storage'),
  samplesDir: path.resolve(REPO_ROOT, 'samples'),
  uploadMaxMb: num(env.UPLOAD_MAX_MB, 50),
  seedOnStart: bool(env.SEED_ON_START, true),
  llm: {
    provider: (env.LLM_PROVIDER || 'openai').toLowerCase(), // openai | ollama | hf
    url: env.LLM_API_URL || '',
    key: env.LLM_API_KEY || '',
    model: env.LLM_MODEL || 'deepseek-coder:6.7b',
    timeoutMs: num(env.LLM_TIMEOUT_MS, 90000),
    temperature: num(env.LLM_TEMPERATURE, 0.1),
    maxTokens: num(env.LLM_MAX_TOKENS, 1500),
    reviewFindings: bool(env.LLM_REVIEW_FINDINGS, false),
  },
  sandbox: {
    mode: (env.SANDBOX_MODE || 'local').toLowerCase(), // docker | local
    image: env.SANDBOX_IMAGE || 'iot-shieldai-sandbox:latest',
    memory: env.SANDBOX_MEMORY || '512m',
    cpus: env.SANDBOX_CPUS || '1',
    timeoutMs: num(env.SANDBOX_TIMEOUT_MS, 60000),
    testTimeoutSec: num(env.SANDBOX_TEST_TIMEOUT_SEC, 5),
  },
  repair: {
    maxAttempts: num(env.MAX_REPAIR_ATTEMPTS, 3),
    perfThreshold: num(env.PERF_REGRESSION_THRESHOLD, 0.10),
  },
}
