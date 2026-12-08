/**
 * Sandbox runner. Every compile / run / analysis command goes through here.
 *  - docker: `docker run --rm --network none` with CPU, memory, pids and time limits
 *  - local : restricted child_process (timeout, ulimits, scrubbed env, `unshare -n` when permitted)
 * Commands are bash scripts executed with the workspace as cwd (/work inside Docker).
 */
import { spawn, spawnSync } from 'node:child_process'
import { config } from '../config.js'
import { logger } from '../utils/logger.js'

export const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`

let unshareOk = null
function canUnshare() {
  if (unshareOk === null) {
    try {
      unshareOk = spawnSync('unshare', ['-n', 'true'], { timeout: 3000 }).status === 0
    } catch {
      unshareOk = false
    }
  }
  return unshareOk
}

let resolvedMode = null
export function sandboxMode() {
  if (resolvedMode) return resolvedMode
  resolvedMode = config.sandbox.mode
  if (resolvedMode === 'docker') {
    const r = spawnSync('docker', ['image', 'inspect', config.sandbox.image], { timeout: 10000 })
    if (r.status !== 0) {
      logger.warn(`SANDBOX_MODE=docker but image ${config.sandbox.image} is not available (run: docker compose build sandbox). Falling back to local restricted mode.`)
      resolvedMode = 'local'
    }
  }
  logger.info(`Sandbox mode: ${resolvedMode}${resolvedMode === 'local' ? (canUnshare() ? ' (network namespace isolation on)' : ' (no network namespace available)') : ''}`)
  return resolvedMode
}

/**
 * @param {object} o
 * @param {string} o.workdir absolute host path mounted as the working directory
 * @param {string} o.script  bash script
 * @param {number} [o.timeoutMs]
 * @param {Record<string,string>} [o.env]
 */
export function runInSandbox({ workdir, script, timeoutMs = config.sandbox.timeoutMs, env = {} }) {
  const mode = sandboxMode()
  const started = Date.now()
  const baseEnv = {
    PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
    LANG: 'C',
    LC_ALL: 'C',
    ASAN_OPTIONS: 'detect_leaks=0:abort_on_error=0:exitcode=86:symbolize=1:allocator_may_return_null=1',
    UBSAN_OPTIONS: 'print_stacktrace=1:halt_on_error=1:exitcode=87',
    ...env,
  }
  let cmd
  let args
  let spawnEnv
  let cwd = workdir
  const limits = 'ulimit -f 102400 2>/dev/null; ulimit -c 0 2>/dev/null;'
  if (mode === 'docker') {
    cmd = 'docker'
    args = [
      'run', '--rm', '-i',
      '--network', 'none',
      '--memory', config.sandbox.memory,
      '--cpus', String(config.sandbox.cpus),
      '--pids-limit', '256',
      '--security-opt', 'no-new-privileges',
      '--cap-drop', 'ALL',
      '--read-only', '--tmpfs', '/tmp:exec,size=256m',
      ...(process.getuid ? ['--user', `${process.getuid()}:${process.getgid()}`] : []),
      '-e', 'HOME=/tmp', '-e', 'TMPDIR=/tmp',
      '-v', `${workdir}:/work`, '-w', '/work',
      ...Object.entries(baseEnv).filter(([k]) => k !== 'PATH').flatMap(([k, v]) => ['-e', `${k}=${v}`]),
      config.sandbox.image,
      'bash', '-c', `${limits}\n${script}`,
    ]
    spawnEnv = process.env
    cwd = undefined
  } else {
    const inner = ['bash', '-c', `${limits}\n${script}`]
    const wrapped = canUnshare() ? ['unshare', '-n', ...inner] : inner
    cmd = 'timeout'
    args = ['--kill-after=3', `${Math.ceil(timeoutMs / 1000)}`, ...wrapped]
    spawnEnv = { ...baseEnv, HOME: workdir, TMPDIR: workdir }
  }

  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const child = spawn(cmd, args, { cwd, env: spawnEnv })
    const cap = (s, chunk) => (s.length > 2_000_000 ? s : s + chunk.toString())
    child.stdout.on('data', (d) => (stdout = cap(stdout, d)))
    child.stderr.on('data', (d) => (stderr = cap(stderr, d)))
    const killer = setTimeout(() => {
      timedOut = true
      child.kill('SIGKILL')
    }, timeoutMs + 10000)
    child.on('error', (e) => {
      clearTimeout(killer)
      resolve({ code: -1, stdout, stderr: stderr + e.message, timedOut, durationMs: Date.now() - started })
    })
    child.on('close', (code) => {
      clearTimeout(killer)
      if (code === 124) timedOut = true
      resolve({ code, stdout, stderr, timedOut, durationMs: Date.now() - started })
    })
    child.stdin.end()
  })
}

const toolCache = new Map()
/** Is a CLI tool available inside the sandbox? (cached) */
export async function toolAvailable(name, workdir) {
  const key = `${sandboxMode()}:${name}`
  if (!toolCache.has(key)) {
    const r = await runInSandbox({ workdir, script: `command -v ${shq(name)} >/dev/null 2>&1`, timeoutMs: 15000 })
    toolCache.set(key, r.code === 0)
  }
  return toolCache.get(key)
}
