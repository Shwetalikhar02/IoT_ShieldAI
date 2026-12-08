/**
 * Custom regex rule set (always available, no external tool needed).
 * Each rule yields { line, column, cwe, severity, ruleId, title, description }.
 */
import { mask, findFunctions, functionAtLine } from '../../utils/cparse.js'

const FORMAT_FUNCS = {
  printf: 0, vprintf: 0, syslog: 1, fprintf: 1, vfprintf: 1, dprintf: 1, sprintf: 1, vsprintf: 1,
  snprintf: 2, vsnprintf: 2, err: 1, warn: 0, warnx: 0, errx: 1,
}

/** Split top-level call arguments starting at index of '('. */
export function callArgs(text, openIdx) {
  const args = []
  let depth = 0
  let cur = ''
  let inStr = null
  for (let i = openIdx; i < text.length; i++) {
    const c = text[i]
    if (inStr) {
      cur += c
      if (c === '\\') cur += text[++i] ?? ''
      else if (c === inStr) inStr = null
      continue
    }
    if (c === '"' || c === "'") {
      inStr = c
      cur += c
      continue
    }
    if (c === '(') {
      if (depth > 0) cur += c
      depth++
    } else if (c === ')') {
      depth--
      if (depth === 0) {
        if (cur.trim()) args.push(cur.trim())
        return { args, end: i }
      }
      cur += c
    } else if (c === ',' && depth === 1) {
      args.push(cur.trim())
      cur = ''
    } else cur += c
  }
  return { args, end: text.length }
}

const isStringLiteral = (s) => /^(L|u8|u|U)?"/.test(s.trim())
const looksBounded = (n) => /sizeof\s*\(|\bMIN\b|\bmin\s*\(|\?/.test(n)

export function runRules(file, code) {
  const out = []
  const m = mask(code) // comments masked, strings kept
  const lines = m.split('\n')
  const rawLines = code.split('\n')
  const fns = findFunctions(code)
  const lineStart = [0]
  for (let i = 0; i < m.length; i++) if (m[i] === '\n') lineStart.push(i + 1)
  const push = (line, col, cwe, severity, ruleId, title, description) =>
    out.push({ file, line, column: col, cwe, severity, ruleId, title, description, tool: 'shield-rules', snippet: rawLines[line - 1]?.trim() })

  lines.forEach((ln, idx) => {
    const line = idx + 1
    let mm
    // --- dangerous copy functions ---
    const reCall = /\b(strcpy|strcat|wcscpy|wcscat|sprintf|vsprintf|gets|memcpy|memmove|scanf|sscanf|fscanf|strncpy)\s*\(/g
    while ((mm = reCall.exec(ln))) {
      const fn = mm[1]
      const col = mm.index + 1
      const absOpen = lineStart[idx] + mm.index + fn.length
      const { args } = callArgs(m, m.indexOf('(', absOpen))
      if (fn === 'strcpy' || fn === 'wcscpy') {
        push(line, col, 'CWE-121', 'critical', 'SR-STRCPY', `Unbounded ${fn}() into fixed buffer`,
          `${fn}(${args[0]}, ${args[1]}) copies a source string of unchecked length into ${args[0]}. Input longer than the destination overflows adjacent memory (stack/heap corruption, possible code execution).`)
      } else if (fn === 'strcat' || fn === 'wcscat') {
        push(line, col, 'CWE-120', 'critical', 'SR-STRCAT', `Unbounded ${fn}()`,
          `${fn}() appends to ${args[0]} without checking the remaining space in the destination buffer.`)
      } else if (fn === 'sprintf' || fn === 'vsprintf') {
        push(line, col, 'CWE-120', 'high', 'SR-SPRINTF', `${fn}() without output size limit`,
          `${fn}() writes formatted output into ${args[0]} with no size limit; long arguments overflow the buffer.`)
      } else if (fn === 'gets') {
        push(line, col, 'CWE-242', 'critical', 'SR-GETS', 'Use of gets()',
          'gets() cannot limit input length and always allows buffer overflow. It was removed from C11.')
      } else if ((fn === 'memcpy' || fn === 'memmove') && args.length === 3 && !looksBounded(args[2]) && !/^\s*\d+[uUlL]*\s*$/.test(args[2])) {
        // bounded if a nearby earlier line compares/clamps one of the length's identifiers (if-guard, ternary, MIN, sizeof)
        const toks = args[2].split(/\W+/).filter((t) => /^[A-Za-z_]\w*$/.test(t) && !['sizeof', 'strlen'].includes(t))
        const guarded = lines.slice(Math.max(0, idx - 6), idx).some((l) => toks.some((t) => new RegExp(`\\b${t}\\b`).test(l)) && /[<>]|\bsizeof\b|\bMIN\b|\bmin\s*\(/.test(l))
        if (!guarded) {
          push(line, col, 'CWE-120', 'high', 'SR-MEMCPY', `${fn}() length not bounded by destination size`,
            `${fn}(${args[0]}, ${args[1]}, ${args[2]}): the length is derived from the source and is never compared against the size of ${args[0]}.`)
        }
      } else if (['scanf', 'sscanf', 'fscanf'].includes(fn)) {
        const fmt = args[fn === 'scanf' ? 0 : 1] || ''
        if (/%s|%\[/.test(fmt)) {
          push(line, col, 'CWE-120', 'high', 'SR-SCANF', `${fn}() %s without field width`,
            `${fn}() reads a string with no maximum field width; long input overflows the destination.`)
        }
      }
    }
    // --- format strings ---
    const reFmt = /\b(printf|vprintf|fprintf|vfprintf|dprintf|syslog|snprintf|vsnprintf|sprintf|vsprintf)\s*\(/g
    while ((mm = reFmt.exec(ln))) {
      const fn = mm[1]
      const absOpen = lineStart[idx] + mm.index + fn.length
      const { args } = callArgs(m, m.indexOf('(', absOpen))
      const fmt = args[FORMAT_FUNCS[fn]]
      if (fmt && !isStringLiteral(fmt) && !/^[A-Z_][A-Z0-9_]*$/.test(fmt) && !/^_\(/.test(fmt)) {
        push(line, mm.index + 1, 'CWE-134', 'high', 'SR-FMT', `Non-literal format string in ${fn}()`,
          `${fn}() uses '${fmt}' as the format string. If an attacker controls it, %x/%s leak memory and %n writes to memory.`)
      }
    }
    // --- integer overflow in allocation size ---
    const reAlloc = /\b(malloc|alloca|realloc)\s*\(/g
    while ((mm = reAlloc.exec(ln))) {
      const absOpen = lineStart[idx] + mm.index + mm[1].length
      const { args } = callArgs(m, m.indexOf('(', absOpen))
      const size = args[mm[1] === 'realloc' ? 1 : 0] || ''
      const stripped = size.replace(/sizeof\s*\([^)]*\)/g, 'S')
      if (/\*/.test(stripped) && /[a-z_]\w*/i.test(stripped.replace(/\bS\b/g, '')) && !/^\s*\d+\s*\*\s*\d+\s*$/.test(stripped)) {
        push(line, mm.index + 1, 'CWE-190', 'high', 'SR-ALLOC-MUL', 'Unchecked multiplication in allocation size',
          `${mm[1]}(${size}): the size multiplication can wrap around, allocating a buffer smaller than the data later written to it (heap overflow).`)
      }
    }
    // --- allocation result used without NULL check ---
    const alloc = ln.match(/(?:^|[\s(*])((?:[A-Za-z_]\w*)(?:\s*(?:->|\.)\s*[A-Za-z_]\w*)*)\s*=\s*(?:\([^()]*\)\s*)?(malloc|calloc|realloc|strdup)\s*\(.*;\s*$/)
    if (alloc) {
      const v = alloc[1].replace(/\s+/g, '')
      const esc = v.replace(/[.*+?^${}()|[\]\\>-]/g, '\\$&')
      const next = lines.slice(idx + 1, idx + 6).filter((l) => l.trim()).slice(0, 3).join('\n')
      const checked = new RegExp(`(!\\s*\\(?\\s*${esc}\\b|\\b${esc}\\s*[!=]=\\s*NULL|NULL\\s*[!=]=\\s*${esc}\\b|if\\s*\\(\\s*${esc}\\s*\\)|assert\\s*\\(\\s*${esc})`).test(next)
      const used = new RegExp(`\\b${esc}\\b`).test(next)
      if (!checked && used) {
        push(line, ln.indexOf(alloc[2]) + 1, 'CWE-690', 'medium', 'SR-UNCHECKED-ALLOC', `${alloc[2]}() result used without NULL check`,
          `'${v}' receives the result of ${alloc[2]}() and is used without checking for NULL. On allocation failure (common on memory-constrained IoT devices) this dereferences NULL and crashes the firmware.`)
      }
    }
    // --- hard-coded credentials ---
    const raw = rawLines[idx]
    const credVar = raw.match(/\b(\w*(?:pass(?:word|wd)?|pwd|secret|token|api_?key|apikey|psk|private_?key|auth_?key)\w*)\s*(?:\[\s*\w*\s*\])?\s*=\s*"([^"]{3,})"/i)
    const credDef = raw.match(/^\s*#\s*define\s+(\w*(?:PASS(?:WORD|WD)?|PWD|SECRET|TOKEN|API_?KEY|PSK|PRIVATE_?KEY)\w*)\s+"([^"]{3,})"/i)
    const c = credDef || credVar
    if (c && !/^(%|\s*$)/.test(c[2]) && !/your_|changeme|example|xxx/i.test(c[2])) {
      push(line, raw.indexOf(c[1]) + 1, 'CWE-798', 'high', 'SR-HARDCODED-CRED', `Hard-coded credential '${c[1]}'`,
        `The secret for '${c[1]}' is embedded in the firmware image. Anyone with the binary (or the source) can extract it and authenticate to the device or its cloud backend.`)
    }
  })

  // --- use-after-free / double free (intra-function, flow-insensitive window) ---
  for (const fn of fns) {
    const body = lines.slice(fn.startLine - 1, fn.endLine)
    body.forEach((ln, k) => {
      const mm = ln.match(/\bfree\s*\(\s*([A-Za-z_][\w.>\-[\]]*)\s*\)\s*;/)
      if (!mm) return
      const v = mm[1]
      const esc = v.replace(/[.*+?^${}()|[\]\\>-]/g, '\\$&')
      for (let j = k + 1; j < body.length; j++) {
        const l = body[j]
        if (new RegExp(`\\b${esc}\\s*=[^=]`).test(l)) break // reassigned
        if (new RegExp(`\\bfree\\s*\\(\\s*${esc}\\s*\\)`).test(l)) {
          push(fn.startLine + k, ln.indexOf('free') + 1, 'CWE-415', 'critical', 'SR-DOUBLE-FREE', `Double free of '${v}'`,
            `'${v}' is freed on line ${fn.startLine + k} and freed again on line ${fn.startLine + j}, corrupting the heap allocator.`)
          break
        }
        if (new RegExp(`(^|[^\\w.>])${esc}(?![\\w])`).test(l) && !/^\s*return\b/.test(l)) {
          push(fn.startLine + k, ln.indexOf('free') + 1, 'CWE-416', 'critical', 'SR-UAF', `Use after free of '${v}'`,
            `'${v}' is freed on line ${fn.startLine + k} but dereferenced again on line ${fn.startLine + j}. The memory may already be reused by another allocation.`)
          break
        }
        if (/^\s*return\b/.test(l)) break
      }
    })
  }
  return out.map((f) => ({ ...f, function: functionAtLine(fns, f.line)?.name }))
}
