/**
 * Light-weight C/C++ structural helpers (no full parser): comment masking,
 * function boundary detection by brace matching, array declarations.
 */
const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'return', 'sizeof', 'else', 'do', 'catch'])

/** Replace comments (and optionally string/char literal bodies) with spaces, preserving offsets & newlines. */
export function mask(code, { strings = false } = {}) {
  let out = ''
  let i = 0
  const n = code.length
  while (i < n) {
    const c = code[i]
    const d = code[i + 1]
    if (c === '/' && d === '/') {
      while (i < n && code[i] !== '\n') (out += ' '), i++
    } else if (c === '/' && d === '*') {
      out += '  '
      i += 2
      while (i < n && !(code[i] === '*' && code[i + 1] === '/')) (out += code[i] === '\n' ? '\n' : ' '), i++
      if (i < n) (out += '  '), (i += 2)
    } else if (c === '"' || c === "'") {
      const q = c
      out += c
      i++
      while (i < n && code[i] !== q && code[i] !== '\n') {
        if (code[i] === '\\' && i + 1 < n) {
          out += strings ? '  ' : code[i] + code[i + 1]
          i += 2
          continue
        }
        out += strings ? ' ' : code[i]
        i++
      }
      if (i < n) (out += code[i]), i++
    } else {
      out += c
      i++
    }
  }
  return out
}

export const lineOfOffset = (code, off) => code.slice(0, off).split('\n').length

/** Find top-level function definitions. Lines are 1-based. */
export function findFunctions(code) {
  const m = mask(code, { strings: true })
  const fns = []
  let depth = 0
  for (let i = 0; i < m.length; i++) {
    const ch = m[i]
    if (ch === '{') {
      if (depth === 0) {
        // look back for ')' (allowing whitespace / qualifiers like const, noexcept)
        let j = i - 1
        while (j >= 0 && /\s/.test(m[j])) j--
        let k = j
        while (k >= 0 && /[\w\s]/.test(m[k]) && m[k] !== ')') k--
        if (m[k] === ')') {
          // find matching '('
          let pd = 0
          let p = k
          for (; p >= 0; p--) {
            if (m[p] === ')') pd++
            else if (m[p] === '(') {
              pd--
              if (pd === 0) break
            }
          }
          let q = p - 1
          while (q >= 0 && /\s/.test(m[q])) q--
          let e = q
          while (q >= 0 && /[\w:~]/.test(m[q])) q--
          const name = m.slice(q + 1, e + 1)
          if (name && !KEYWORDS.has(name) && /^[A-Za-z_~][\w:~]*$/.test(name)) {
            // signature start: walk back whole lines that belong to the declaration
            let sigStart = m.lastIndexOf('\n', q) + 1
            for (;;) {
              if (sigStart === 0) break
              const prevStart = m.lastIndexOf('\n', sigStart - 2) + 1
              const prev = m.slice(prevStart, sigStart - 1).trim()
              if (!prev || prev.startsWith('#') || /[;{}]$/.test(prev) || prev.endsWith(':')) break
              sigStart = prevStart
            }
            while (/\s/.test(m[sigStart])) sigStart++
            const end = matchBrace(m, i)
            const signature = code.slice(sigStart, i).replace(/\s+/g, ' ').trim()
            const returnType = code.slice(sigStart, q + 1).replace(/\s+/g, ' ').replace(/\b(static|inline|extern)\b/g, '').trim()
            fns.push({
              name,
              signature,
              returnType,
              params: code.slice(p + 1, k).replace(/\s+/g, ' ').trim(),
              start: sigStart,
              bodyStart: i,
              end,
              startLine: lineOfOffset(code, sigStart),
              endLine: lineOfOffset(code, end),
            })
            i = end
            continue
          }
        }
      }
      depth++
    } else if (ch === '}') depth = Math.max(0, depth - 1)
  }
  return fns
}

export function matchBrace(m, open) {
  let d = 0
  for (let i = open; i < m.length; i++) {
    if (m[i] === '{') d++
    else if (m[i] === '}') {
      d--
      if (d === 0) return i
    }
  }
  return m.length - 1
}

export const functionAtLine = (fns, line) => fns.find((f) => line >= f.startLine && line <= f.endLine)

/** Map of array name -> declared size expression, scanning the given code. */
export function arrayDecls(code) {
  const out = new Map()
  const re = /\b(?:unsigned\s+|signed\s+|const\s+)?(?:char|uint8_t|int8_t|u8|byte|wchar_t|int|uint16_t|uint32_t|int16_t|int32_t|short|long|float|double|[A-Za-z_]\w*_t)\s+\*?\s*([A-Za-z_]\w*)\s*\[\s*([^\]\n]+?)\s*\]/g
  let mm
  const masked = mask(code)
  while ((mm = re.exec(masked))) out.set(mm[1], mm[2])
  return out
}

export function defaultReturnFor(returnType) {
  const t = (returnType || '').trim()
  if (!t || /^void$/.test(t) || /\bvoid\s*$/.test(t)) return 'return;'
  if (t.includes('*')) return 'return NULL;'
  if (/\bbool\b/.test(t)) return 'return false;'
  return 'return -1;'
}
