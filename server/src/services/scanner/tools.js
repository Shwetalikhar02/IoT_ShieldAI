/** Adapters for external static analysers; all run through the sandbox. */
import path from 'node:path'
import { runInSandbox, toolAvailable, shq } from '../sandbox.js'
import { normCwe } from './cwe.js'

const rel = (p) => p.replace(/^\/work\//, '').replace(/^\.\//, '')

// ---------------------------------------------------------------- cppcheck
const CPPCHECK_IGNORE = new Set(['missingInclude', 'missingIncludeSystem', 'checkersReport', 'unmatchedSuppression', 'toomanyconfigs', 'normalCheckLevelMaxBranches', 'unusedFunction', 'syntaxError', 'internalAstError', 'preprocessorErrorDirective'])
const CPPCHECK_CWE = { bufferAccessOutOfBounds: 'CWE-787', arrayIndexOutOfBounds: 'CWE-787', doubleFree: 'CWE-415', deallocuse: 'CWE-416', useAfterFree: 'CWE-416', nullPointer: 'CWE-476', memleak: 'CWE-401', uninitvar: 'CWE-457', invalidscanf: 'CWE-120', wrongPrintfScanfArgNum: 'CWE-685' }

export async function runCppcheck(workdir, includes = []) {
  if (!(await toolAvailable('cppcheck', workdir))) return { available: false, findings: [] }
  const inc = includes.map((i) => `-I ${shq(i)}`).join(' ')
  const tpl = '{file}|{line}|{column}|{severity}|{id}|{cwe}|{message}'
  const r = await runInSandbox({
    workdir,
    script: `cppcheck --enable=warning --inconclusive --quiet --inline-suppr --suppress=missingIncludeSystem ${inc} --template=${shq(tpl)} . 2>&1 1>/dev/null`,
  })
  const findings = []
  for (const line of r.stdout.split('\n')) {
    const parts = line.split('|')
    if (parts.length < 7) continue
    const [file, ln, col, sev, id, cwe, ...msg] = parts
    if (CPPCHECK_IGNORE.has(id) || !['error', 'warning'].includes(sev)) continue
    findings.push({
      file: rel(file), line: Number(ln) || 1, column: Number(col) || 1,
      cwe: normCwe(cwe) || CPPCHECK_CWE[id] || null,
      severity: sev === 'error' ? 'high' : 'medium',
      ruleId: `cppcheck:${id}`, tool: 'cppcheck', title: id, description: msg.join('|').trim(),
    })
  }
  return { available: true, findings, raw: r.stdout.slice(0, 20000) }
}

// ---------------------------------------------------------------- flawfinder
function parseCsv(text) {
  const rows = []
  let row = []
  let cur = ''
  let q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) {
      if (c === '"' && text[i + 1] === '"') (cur += '"'), i++
      else if (c === '"') q = false
      else cur += c
    } else if (c === '"') q = true
    else if (c === ',') row.push(cur), (cur = '')
    else if (c === '\n') row.push(cur), rows.push(row), (row = []), (cur = '')
    else if (c !== '\r') cur += c
  }
  if (cur || row.length) row.push(cur), rows.push(row)
  return rows
}
const FF_IGNORE = new Set(['char', 'wchar_t', 'TCHAR', 'strlen', 'read', 'open', 'fopen', 'equal', 'getenv', 'random', 'srand', 'rand'])
const FF_SEV = { 5: 'critical', 4: 'high', 3: 'medium', 2: 'low', 1: 'low', 0: 'low' }

export async function runFlawfinder(workdir) {
  if (!(await toolAvailable('flawfinder', workdir))) return { available: false, findings: [] }
  const r = await runInSandbox({ workdir, script: 'flawfinder --csv --minlevel=2 --quiet --dataonly . 2>/dev/null' })
  const rows = parseCsv(r.stdout)
  const head = rows.shift() || []
  const ix = (n) => head.indexOf(n)
  const findings = []
  for (const row of rows) {
    if (row.length < 8) continue
    const name = row[ix('Name')]
    if (FF_IGNORE.has(name)) continue
    const level = Number(row[ix('Level')])
    findings.push({
      file: rel(row[ix('File')]), line: Number(row[ix('Line')]) || 1, column: Number(row[ix('Column')]) || 1,
      cwe: normCwe((row[ix('CWEs')] || '').split(/[,!/]/)[0]),
      severity: FF_SEV[level] || 'low',
      ruleId: `flawfinder:${name}`, tool: 'flawfinder', title: `${name}()`,
      description: `${row[ix('Warning')]}${row[ix('Suggestion')] ? ` Suggestion: ${row[ix('Suggestion')]}` : ''}`.trim(),
    })
  }
  return { available: true, findings }
}

// ---------------------------------------------------------------- clang-tidy
const TIDY_CHECKS = [
  '-*', 'clang-analyzer-*', 'bugprone-*', 'cert-*',
  '-clang-analyzer-security.insecureAPI.DeprecatedOrUnsafeBufferHandling',
  '-bugprone-easily-swappable-parameters', '-cert-err33-c', '-bugprone-reserved-identifier', '-cert-dcl37-c', '-cert-dcl51-cpp',
  '-bugprone-narrowing-conversions', '-bugprone-implicit-widening-of-multiplication-result', '-cert-dcl03-c', '-bugprone-assignment-in-if-condition',
  '-clang-analyzer-deadcode.DeadStores', '-bugprone-branch-clone',
].join(',')
const TIDY_CWE = [
  [/insecureAPI\.strcpy/, 'CWE-120'], [/insecureAPI\.gets/, 'CWE-242'], [/unix\.Malloc/, null], [/NullDereference|null-dereference/i, 'CWE-476'],
  [/cert-err34-c/, 'CWE-190'], [/bugprone-not-null-terminated/, 'CWE-170'], [/ArrayBound|OutOfBound/i, 'CWE-787'], [/unix\.cstring\.BadSizeArg/, 'CWE-120'],
  [/bugprone-sizeof/, 'CWE-467'], [/cert-msc30-c|cert-msc50-cpp|cert-msc32-c/, 'CWE-338'], [/cert-env33-c/, 'CWE-78'], [/core\.uninitialized|UndefReturn/, 'CWE-457'],
  [/bugprone-suspicious-memory-comparison|cert-exp42-c/, 'CWE-758'], [/core\.DivideZero/, 'CWE-369'], [/StackAddressEscape/, 'CWE-562'], [/bugprone-signed-char-misuse|cert-str34-c/, 'CWE-704'],
]
function tidyCwe(check, msg) {
  if (/unix\.Malloc|MallocChecker/.test(check)) {
    if (/released memory|after it is (released|freed)|after free|freed memory/i.test(msg)) return 'CWE-416'
    if (/twice|double free/i.test(msg)) return 'CWE-415'
    if (/leak/i.test(msg)) return 'CWE-401'
    return 'CWE-664'
  }
  for (const [re, cwe] of TIDY_CWE) if (re.test(check)) return cwe
  return null
}

export async function runClangTidy(workdir, files, includes = [], flags = []) {
  if (!(await toolAvailable('clang-tidy', workdir))) return { available: false, findings: [] }
  const findings = []
  const src = files.filter((f) => /\.(c|cc|cpp|cxx|ino)$/i.test(f))
  if (!src.length) return { available: true, findings }
  const inc = includes.map((i) => `-I${shq(i)}`).join(' ')
  const extra = flags.filter((f) => /^-(D|std=|I)/.test(f)).map(shq).join(' ')
  // one invocation for all files keeps sandbox overhead low
  const script = src
    .map((f) => {
      const std = /\.c$/i.test(f) ? '-std=gnu11' : '-std=gnu++17'
      return `clang-tidy ${shq(f)} --quiet --checks=${shq(TIDY_CHECKS)} -- ${std} ${inc} ${extra} 2>/dev/null`
    })
    .join('\n')
  const r = await runInSandbox({ workdir, script, timeoutMs: 180000 })
  const re = /^(.+?):(\d+):(\d+):\s+(warning|error):\s+(.*?)\s+\[([\w.,-]+)\]\s*$/
  for (const line of r.stdout.split('\n')) {
    const mm = line.match(re)
    if (!mm) continue
    const [, file, ln, col, sev, msg, check] = mm
    if (check.startsWith('clang-diagnostic')) continue
    const f = rel(path.isAbsolute(file) ? path.relative(workdir, file) : file)
    if (f.startsWith('..')) continue
    findings.push({
      file: f, line: Number(ln), column: Number(col), cwe: tidyCwe(check, msg),
      severity: sev === 'error' ? 'high' : /clang-analyzer/.test(check) ? 'high' : 'medium',
      ruleId: `clang-tidy:${check}`, tool: 'clang-tidy', title: check, description: msg,
    })
  }
  return { available: true, findings }
}
