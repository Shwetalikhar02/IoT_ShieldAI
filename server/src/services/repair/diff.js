import { createTwoFilesPatch, structuredPatch } from 'diff'

export const unifiedDiff = (file, before, after) =>
  createTwoFilesPatch(`a/${file}`, `b/${file}`, before, after, '', '', { context: 3 })

/** Map an old (1-based) line number to the new file, returning [from,to] region. */
export function mapLine(before, after, line) {
  const p = structuredPatch('a', 'b', before, after, '', '', { context: 0 })
  let delta = 0
  for (const h of p.hunks) {
    const oldEnd = h.oldStart + Math.max(h.oldLines, 1) - 1
    if (line < h.oldStart) break
    if (line <= oldEnd) return [h.newStart, h.newStart + Math.max(h.newLines, 1) - 1]
    delta += h.newLines - h.oldLines
  }
  return [line + delta, line + delta]
}

/** New-file line ranges touched by a change. */
export function changedRegions(before, after) {
  const p = structuredPatch('a', 'b', before, after, '', '', { context: 0 })
  return p.hunks.map((h) => [h.newStart, h.newStart + Math.max(h.newLines, 1) - 1])
}
