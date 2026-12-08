/**
 * Module 2b - LLM repair. Sends the vulnerable function (or a window around a
 * global-scope finding) plus context, CWE and tool message; splices the fixed
 * region back into the file.
 */
import { chat, extractCode } from '../llm/client.js'
import { findFunctions, functionAtLine } from '../../utils/cparse.js'
import { locateLine } from './locate.js'
import { cweTitle } from '../scanner/cwe.js'

const SYSTEM = `You are a senior embedded C/C++ security engineer repairing IoT firmware.
Rules:
- Return ONLY the fixed code region in a single \`\`\`c fenced block. No explanations.
- Keep the same function name, signature, return type and observable behaviour for valid inputs.
- Do not add new dependencies or headers beyond the C standard library already in use.
- Make the minimal change that removes the vulnerability. Never delete functionality, never add early returns that skip the original logic for valid input.`

export function regionFor(content, finding) {
  const idx = locateLine(content, finding)
  const line = idx >= 0 ? idx + 1 : finding.line
  const fn = functionAtLine(findFunctions(content), line)
  if (fn) return { start: fn.start, end: fn.end + 1, kind: 'function', name: fn.name, line }
  const lines = content.split('\n')
  const a = Math.max(0, line - 6)
  const b = Math.min(lines.length, line + 5)
  const start = lines.slice(0, a).join('\n').length + (a ? 1 : 0)
  const end = lines.slice(0, b).join('\n').length
  return { start, end, kind: 'window', name: null, line }
}

export async function llmRepair({ finding, content, file, feedback, previousAttempt }) {
  const region = regionFor(content, finding)
  const code = content.slice(region.start, region.end)
  const lines = content.split('\n')
  const ctxStart = Math.max(0, lines.findIndex((l) => /#\s*include/.test(l)))
  const header = lines.slice(ctxStart, ctxStart + 25).filter((l) => /^\s*(#|typedef|struct|static|extern|const)/.test(l)).join('\n')
  const user = `File: ${file}
Vulnerability: ${finding.cwe || ''} ${cweTitle(finding.cwe)}
Reported by: ${(finding.tools || [finding.tool]).join(', ')}
Line ${region.line}: ${finding.snippet}
Tool message: ${finding.description}

File-level context (includes / types):
\`\`\`c
${header}
\`\`\`

Vulnerable ${region.kind === 'function' ? `function \`${region.name}\`` : 'code region'}:
\`\`\`c
${code}
\`\`\`
${previousAttempt ? `\nYour previous attempt:\n\`\`\`c\n${previousAttempt}\n\`\`\`\n` : ''}${feedback ? `\nThe previous fix FAILED verification:\n${feedback.slice(0, 3000)}\nFix the problem.\n` : ''}
Return only the fixed ${region.kind === 'function' ? 'function, keep the same signature and behavior, no new dependencies' : 'code region (same lines, fixed)'}.`

  const text = await chat([{ role: 'system', content: SYSTEM }, { role: 'user', content: user }])
  const crlf = content.includes('\r\n')
  let fixed = extractCode(text).replace(/\r\n/g, '\n').replace(/\n$/, '')
  if (crlf) fixed = fixed.replace(/\n/g, '\r\n')
  if (!fixed.trim()) throw new Error('LLM returned no code')
  if (region.kind === 'function' && !new RegExp(`\\b${region.name}\\s*\\(`).test(fixed)) {
    throw new Error(`LLM output does not contain function ${region.name}()`)
  }
  const newContent = content.slice(0, region.start) + fixed + content.slice(region.end)
  return { content: newContent, regionCode: fixed, prompt: user }
}
