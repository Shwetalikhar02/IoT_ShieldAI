/**
 * Module 2a - deterministic rule-based fixes for known vulnerable patterns.
 * Each fixer receives the current file content and the located line and returns
 * { content, ruleId, description } or null when it does not apply.
 */
import { callArgs } from '../scanner/rules.js'
import { mask, findFunctions, functionAtLine, defaultReturnFor } from '../../utils/cparse.js'
import { locateLine, indentOf, ensureInclude } from './locate.js'
import { cweFamily } from '../scanner/cwe.js'

/** Is `expr` a fixed-size array (so sizeof(expr) is its capacity)? */
function isArray(expr, fnCode, projectCode) {
  const e = expr.trim().replace(/^\(|\)$/g, '')
  if (/[\s+\-*&]/.test(e.replace(/->|\.|\[.*?\]/g, ''))) return false
  const simple = e.match(/^[A-Za-z_]\w*$/)
  const member = e.match(/(?:->|\.)\s*([A-Za-z_]\w*)$/)
  const name = simple ? simple[0] : member ? member[1] : null
  if (!name) return false
  const decl = new RegExp(`\\b${name}\\s*\\[\\s*[^\\]\\s][^\\]]*\\]`)
  if (simple) return decl.test(mask(fnCode)) || decl.test(mask(projectCode))
  return decl.test(mask(projectCode))
}

/** Find a call `fn(` on line idx and return its parsed args + absolute span. */
function findCall(content, idx, fnRe) {
  const lines = content.split('\n')
  const start = lines.slice(0, idx).join('\n').length + (idx ? 1 : 0)
  const m = mask(content)
  const re = new RegExp(`\\b(${fnRe})\\s*\\(`, 'g')
  re.lastIndex = start
  const mm = re.exec(m)
  if (!mm || mm.index > start + lines[idx].length) return null
  const open = m.indexOf('(', mm.index)
  const { args, end } = callArgs(content, open)
  return { name: mm[1], args, start: mm.index, end: end + 1 }
}

const splice = (s, a, b, ins) => s.slice(0, a) + ins + s.slice(b)

/** Statement is alone on its line inside a block (safe to expand to several statements). */
function standaloneStatement(lines, idx, callStart, content) {
  const lineStart = lines.slice(0, idx).join('\n').length + (idx ? 1 : 0)
  const before = content.slice(lineStart, callStart)
  const prev = (lines[idx - 1] || '').trim()
  const braceless = /^(if|else|for|while)\b.*\)\s*$|^else\s*$/.test(prev)
  return /^\s*$/.test(before) && /;\s*$/.test(lines[idx].replace(/\/\/.*$/, '')) && !braceless
}

const FIXERS = [
  {
    id: 'R-STRCPY',
    match: (line) => /\b(strcpy|wcscpy)\s*\(/.test(line),
    apply(ctx) {
      const c = findCall(ctx.content, ctx.idx, 'strcpy')
      if (!c || c.args.length !== 2) return null
      const [dst, src] = c.args
      if (!isArray(dst, ctx.fnCode, ctx.projectCode)) return null
      const lines = ctx.content.split('\n')
      if (standaloneStatement(lines, ctx.idx, c.start, ctx.content)) {
        const ind = indentOf(lines[ctx.idx])
        const semi = ctx.content.indexOf(';', c.end)
        const repl = `strncpy(${dst}, ${src}, sizeof(${dst}) - 1);\n${ind}${dst}[sizeof(${dst}) - 1] = '\\0';`
        return { content: splice(ctx.content, c.start, semi + 1, repl), description: `Replaced strcpy() with strncpy() bounded by sizeof(${dst}) - 1 and forced NUL termination.` }
      }
      return { content: splice(ctx.content, c.start, c.end, `snprintf(${dst}, sizeof(${dst}), "%s", ${src})`), description: `Replaced strcpy() with snprintf() bounded by sizeof(${dst}).` }
    },
  },
  {
    id: 'R-STRCAT',
    match: (line) => /\bstrcat\s*\(/.test(line),
    apply(ctx) {
      const c = findCall(ctx.content, ctx.idx, 'strcat')
      if (!c || c.args.length !== 2) return null
      const [dst, src] = c.args
      if (!isArray(dst, ctx.fnCode, ctx.projectCode)) return null
      return { content: splice(ctx.content, c.start, c.end, `strncat(${dst}, ${src}, sizeof(${dst}) - strlen(${dst}) - 1)`), description: `Replaced strcat() with strncat() limited to the space left in ${dst}.` }
    },
  },
  {
    id: 'R-SPRINTF',
    match: (line) => /\bv?sprintf\s*\(/.test(line),
    apply(ctx) {
      const c = findCall(ctx.content, ctx.idx, 'v?sprintf')
      if (!c || c.args.length < 2) return null
      const [dst, ...rest] = c.args
      if (!isArray(dst, ctx.fnCode, ctx.projectCode)) return null
      const fn = c.name === 'vsprintf' ? 'vsnprintf' : 'snprintf'
      return { content: splice(ctx.content, c.start, c.end, `${fn}(${dst}, sizeof(${dst}), ${rest.join(', ')})`), description: `Replaced ${c.name}() with ${fn}() bounded by sizeof(${dst}); output is truncated instead of overflowing.` }
    },
  },
  {
    id: 'R-GETS',
    match: (line) => /\bgets\s*\(/.test(line),
    apply(ctx) {
      const c = findCall(ctx.content, ctx.idx, 'gets')
      if (!c || c.args.length !== 1) return null
      const [dst] = c.args
      if (!isArray(dst, ctx.fnCode, ctx.projectCode)) return null
      const lines = ctx.content.split('\n')
      let content = splice(ctx.content, c.start, c.end, `fgets(${dst}, sizeof(${dst}), stdin)`)
      if (standaloneStatement(lines, ctx.idx, c.start, ctx.content)) {
        const l2 = content.split('\n')
        l2.splice(ctx.idx + 1, 0, `${indentOf(lines[ctx.idx])}${dst}[strcspn(${dst}, "\\n")] = '\\0';`)
        content = ensureInclude(l2.join('\n'), '<string.h>')
      }
      return { content, description: `Replaced gets() with fgets() bounded by sizeof(${dst}) and stripped the trailing newline to keep gets() semantics.` }
    },
  },
  {
    id: 'R-FORMAT',
    match: (line, f) => cweFamily(f.cwe) === 'fmt' || /\b(printf|fprintf|syslog|dprintf)\s*\(/.test(line),
    apply(ctx) {
      const pos = { printf: 0, vprintf: 0, fprintf: 1, vfprintf: 1, dprintf: 1, syslog: 1, snprintf: 2, vsnprintf: 2 }
      const c = findCall(ctx.content, ctx.idx, 'printf|vprintf|fprintf|vfprintf|dprintf|syslog|snprintf|vsnprintf')
      if (!c) return null
      const at = pos[c.name]
      const fmt = c.args[at]
      if (!fmt || /^"/.test(fmt) || c.args.length !== at + 1) return null
      const args = [...c.args.slice(0, at), '"%s"', fmt]
      return { content: splice(ctx.content, c.start, c.end, `${c.name}(${args.join(', ')})`), description: `Passed '${fmt}' as data through a constant "%s" format so attacker-controlled % directives are printed, not interpreted.` }
    },
  },
  {
    id: 'R-MEMCPY',
    match: (line, f) => /\bmem(cpy|move)\s*\(/.test(line) && cweFamily(f.cwe) === 'bof',
    apply(ctx) {
      const c = findCall(ctx.content, ctx.idx, 'memcpy|memmove')
      if (!c || c.args.length !== 3) return null
      const [dst, src, n] = c.args
      if (!isArray(dst, ctx.fnCode, ctx.projectCode) || /^\s*\d+[uUlL]*\s*$/.test(n)) return null
      const strCopy = n.replace(/\s+/g, '').match(/^strlen\((.+)\)\+1$/)
      if (strCopy && strCopy[1] === src.replace(/\s+/g, '')) {
        return { content: splice(ctx.content, c.start, c.end, `snprintf(${dst}, sizeof(${dst}), "%s", ${src})`), description: `The ${c.name}() copied a whole C string (strlen + 1) into ${dst}; replaced with snprintf() bounded by sizeof(${dst}), which always NUL-terminates.` }
      }
      return { content: splice(ctx.content, c.start, c.end, `${c.name}(${dst}, ${src}, ((${n}) < sizeof(${dst}) ? (${n}) : sizeof(${dst})))`), description: `Clamped the ${c.name}() length to sizeof(${dst}).` }
    },
  },
  {
    id: 'R-ALLOC-MUL',
    match: (line, f) => /\bmalloc\s*\(/.test(line) && cweFamily(f.cwe) === 'int',
    apply(ctx) {
      const c = findCall(ctx.content, ctx.idx, 'malloc')
      if (!c || c.args.length !== 1) return null
      let size = c.args[0].trim()
      for (let k = 0; k < 4; k++) {
        size = size.replace(/^\(\s*(?:const\s+)?(?:unsigned\s+)?[A-Za-z_]\w*\s*\)\s*/, '').trim() // drop cast
        if (/^\(.*\)$/.test(size) && callArgs(`f${size}`, 1).end === size.length) size = size.slice(1, -1).trim()
      }
      const parts = []
      let depth = 0
      let cur = ''
      for (const ch of size) {
        if (ch === '(') depth++
        if (ch === ')') depth--
        if (ch === '*' && depth === 0) (parts.push(cur.trim()), (cur = ''))
        else cur += ch
      }
      parts.push(cur.trim())
      if (parts.length < 2 || parts.some((p) => !p || /[+\-/%]/.test(p.replace(/\(.*?\)/g, '')))) return null
      const [a, ...b] = parts
      return { content: splice(ctx.content, c.start, c.end, `calloc(${a}, ${b.join(' * ')})`), description: `Replaced malloc(${c.args[0].trim()}) with calloc(${a}, ${b.join(' * ')}); calloc() detects multiplication overflow and returns NULL instead of a short buffer.` }
    },
  },
  {
    id: 'R-ATOI',
    match: (line) => /\bato(i|l)\s*\(/.test(line),
    apply(ctx) {
      let content = ctx.content
      let changed = 0
      for (;;) {
        const c = findCall(content, ctx.idx, 'atoi|atol')
        if (!c || c.args.length !== 1) break
        const cast = c.name === 'atoi' ? '(int)' : ''
        content = splice(content, c.start, c.end, `${cast}strtol(${c.args[0]}, NULL, 10)`)
        changed++
      }
      if (!changed) return null
      return { content: ensureInclude(content, '<stdlib.h>'), description: 'Replaced atoi() with strtol(), which has defined behaviour on out-of-range input (atoi() is undefined on overflow).' }
    },
  },
  {
    id: 'R-UAF-REORDER',
    match: (line, f) => cweFamily(f.cwe) === 'uaf' && f.cwe !== 'CWE-415',
    apply(ctx) {
      const lines = ctx.content.split('\n')
      const m = mask(ctx.content).split('\n')
      let idx = ctx.idx
      for (let k = 0; k < 15 && idx >= 0 && !/\bfree\s*\(/.test(m[idx]); k++) idx--
      if (idx < 0) return null
      const mm = m[idx].match(/^\s*free\s*\(\s*([^;]+?)\s*\)\s*;\s*$/)
      if (!mm) return null
      const v = mm[1]
      const esc = v.replace(/[.*+?^${}()|[\]\\>-]/g, '\\$&')
      const use = new RegExp(`(^|[^\\w.>])${esc}(?![\\w])`)
      // find the last statement in the same block that still uses v (nested blocks count as one statement)
      let depth = 0
      let lastUse = -1
      let pending = false
      for (let j = idx + 1; j < m.length; j++) {
        const l = m[j]
        if (new RegExp(`\\b${esc}\\s*=[^=]`).test(l) && depth === 0) break
        const opens = (l.match(/{/g) || []).length
        const closes = (l.match(/}/g) || []).length
        if (depth === 0 && closes > opens && !opens) break // end of enclosing block
        if (depth === 0 && /^\s*(return|break|continue|goto)\b/.test(l)) break
        if (use.test(l)) pending = true
        depth += opens - closes
        if (depth <= 0) {
          depth = 0
          if (pending) lastUse = j
          pending = false
        }
      }
      if (lastUse < 0) return null
      const ind = indentOf(lines[idx])
      lines.splice(lastUse + 1, 0, `${ind}free(${v});`, `${ind}${v} = NULL;`)
      lines.splice(idx, 1)
      return { content: lines.join('\n'), description: `Moved free(${v}) after its last use (line ${lastUse + 1}) and set ${v} to NULL, so the buffer is no longer read after it is released.` }
    },
  },
  {
    id: 'R-FREE-NULL',
    match: (line, f) => ['uaf'].includes(cweFamily(f.cwe)) || /\bfree\s*\(/.test(line),
    apply(ctx) {
      const lines = ctx.content.split('\n')
      let idx = ctx.idx
      // UAF reported at the use: walk back to the free()
      for (let k = 0; k < 15 && idx >= 0 && !/\bfree\s*\(/.test(lines[idx]); k++) idx--
      if (idx < 0 || !/\bfree\s*\(/.test(lines[idx])) return null
      const mm = lines[idx].match(/\bfree\s*\(\s*([^;]+?)\s*\)\s*;/)
      if (!mm) return null
      const v = mm[1]
      if (new RegExp(`^\\s*${v.replace(/[.*+?^${}()|[\]\\>-]/g, '\\$&')}\\s*=\\s*NULL`).test(lines[idx + 1] || '')) return null
      const before = lines[idx].slice(0, lines[idx].indexOf(mm[0])).trim()
      const prev = (lines[idx - 1] || '').trim()
      if (before || /^(if|else|for|while)\b.*\)\s*$|^else\s*$/.test(prev)) {
        lines[idx] = lines[idx].replace(mm[0], `{ free(${v}); ${v} = NULL; }`)
      } else {
        lines.splice(idx + 1, 0, `${indentOf(lines[idx])}${v} = NULL;`)
      }
      return { content: ensureInclude(lines.join('\n'), '<stddef.h>'), description: `Set ${v} to NULL immediately after free() so later dereferences hit a defined NULL instead of reused heap memory and a second free() becomes a no-op.` }
    },
  },
  {
    id: 'R-HARDCODED-SECRET',
    match: (line, f) => cweFamily(f.cwe) === 'cred',
    apply(ctx) {
      const lines = ctx.content.split('\n')
      const line = lines[ctx.idx]
      const def = line.match(/^(\s*)#\s*define\s+(\w+)\s+"([^"]*)"/)
      if (def) {
        const [, ind, name] = def
        lines.splice(ctx.idx, 1,
          `${ind}/* ShieldAI: secret removed from source; provision it at build time (-D${name}=...) or from secure storage */`,
          `${ind}#ifndef ${name}`, `${ind}#define ${name} ""`, `${ind}#endif`)
        return { content: lines.join('\n'), description: `Removed the hard-coded value of ${name}; it now defaults to empty and must be injected at build/provisioning time.` }
      }
      const v = line.match(/\b([A-Za-z_]\w*)\s*(\[\s*\w*\s*\])?\s*=\s*"([^"]*)"/)
      if (!v) return null
      const macro = `SHIELD_SECRET_${v[1].toUpperCase()}`
      const ind = indentOf(line)
      const newLine = line.replace(/=\s*"[^"]*"/, `= ${macro}`)
      lines.splice(ctx.idx, 1,
        `${ind}/* ShieldAI: secret removed from source; provision it at build time (-D${macro}=...) or from secure storage */`,
        `${ind}#ifndef ${macro}`, `${ind}#define ${macro} ""`, `${ind}#endif`, newLine)
      return { content: lines.join('\n'), description: `Moved the literal secret of '${v[1]}' out of the source into the ${macro} build-time configuration macro (empty by default).` }
    },
  },
  {
    id: 'R-NULL-CHECK',
    match: (line, f) => cweFamily(f.cwe) === 'null' && /=\s*(\([^)]*\)\s*)?(malloc|calloc|realloc|strdup)\s*\(/.test(line),
    apply(ctx) {
      const lines = ctx.content.split('\n')
      const mm = lines[ctx.idx].match(/([A-Za-z_][\w.>\-[\]]*)\s*=\s*(\([^)]*\)\s*)?(malloc|calloc|realloc|strdup)\s*\(/)
      if (!mm || !/;\s*$/.test(lines[ctx.idx])) return null
      const fn = functionAtLine(findFunctions(ctx.content), ctx.idx + 1)
      const ind = indentOf(lines[ctx.idx])
      lines.splice(ctx.idx + 1, 0, `${ind}if (${mm[1]} == NULL) {`, `${ind}    ${defaultReturnFor(fn?.returnType)}`, `${ind}}`)
      return { content: lines.join('\n'), description: `Added a NULL check after ${mm[3]}() so allocation failure is handled instead of dereferenced.` }
    },
  },
]

/**
 * Try every matching fixer for a finding.
 * @returns {{content:string, ruleId:string, description:string}|null}
 */
export function applyRuleFix(finding, content, projectCode = '', skip = []) {
  const idx = locateLine(content, finding)
  if (idx < 0) return null
  const line = content.split('\n')[idx]
  const fns = findFunctions(content)
  const fn = functionAtLine(fns, idx + 1)
  const fnCode = fn ? content.slice(fn.start, fn.end + 1) : ''
  const ctx = { content, idx, finding, fnCode, projectCode: projectCode || content }
  for (const fx of FIXERS) {
    if (skip.includes(fx.id) || !fx.match(line, finding)) continue
    try {
      const r = fx.apply(ctx)
      if (r && r.content !== content) return { ...r, ruleId: fx.id }
    } catch {
      /* fall through to next fixer */
    }
  }
  return null
}

export const RULE_IDS = FIXERS.map((f) => f.id)
