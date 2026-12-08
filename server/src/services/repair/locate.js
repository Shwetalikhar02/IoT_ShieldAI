/** Locate a finding's line in (possibly already patched) file content. Returns 0-based index or -1. */
export function locateLine(content, finding) {
  const lines = content.split('\n')
  const want = (finding.snippet || '').trim()
  const guess = Math.max(0, Math.min(lines.length - 1, (finding.line || 1) - 1))
  if (!want) return guess
  if (lines[guess]?.trim() === want) return guess
  for (let d = 1; d < 80; d++) {
    for (const i of [guess - d, guess + d]) if (i >= 0 && i < lines.length && lines[i].trim() === want) return i
  }
  return -1
}

export const indentOf = (line) => line.match(/^\s*/)[0]

export function ensureInclude(content, header) {
  if (new RegExp(`#\\s*include\\s*${header.replace(/[<>.]/g, '\\$&')}`).test(content)) return content
  const lines = content.split('\n')
  let last = -1
  lines.forEach((l, i) => {
    if (/^\s*#\s*include\b/.test(l)) last = i
  })
  lines.splice(last + 1, 0, `#include ${header}`)
  return lines.join('\n')
}
