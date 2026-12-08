/** CWE knowledge used for severity baselines, titles and dedupe families. */
export const CWE_INFO = {
  'CWE-119': { title: 'Improper Restriction of Operations within Memory Buffer', severity: 'critical', family: 'bof' },
  'CWE-120': { title: 'Buffer Copy without Checking Size of Input', severity: 'critical', family: 'bof' },
  'CWE-121': { title: 'Stack-based Buffer Overflow', severity: 'critical', family: 'bof' },
  'CWE-122': { title: 'Heap-based Buffer Overflow', severity: 'critical', family: 'bof' },
  'CWE-787': { title: 'Out-of-bounds Write', severity: 'critical', family: 'bof' },
  'CWE-125': { title: 'Out-of-bounds Read', severity: 'high', family: 'bof' },
  'CWE-126': { title: 'Buffer Over-read', severity: 'high', family: 'bof' },
  'CWE-242': { title: 'Use of Inherently Dangerous Function (gets)', severity: 'critical', family: 'bof' },
  'CWE-676': { title: 'Use of Potentially Dangerous Function', severity: 'medium', family: 'bof' },
  'CWE-170': { title: 'Improper Null Termination', severity: 'low', family: 'term' },
  'CWE-134': { title: 'Use of Externally-Controlled Format String', severity: 'high', family: 'fmt' },
  'CWE-190': { title: 'Integer Overflow or Wraparound', severity: 'high', family: 'int' },
  'CWE-191': { title: 'Integer Underflow', severity: 'high', family: 'int' },
  'CWE-680': { title: 'Integer Overflow to Buffer Overflow', severity: 'critical', family: 'int' },
  'CWE-20': { title: 'Improper Input Validation', severity: 'medium', family: 'input' },
  'CWE-416': { title: 'Use After Free', severity: 'critical', family: 'uaf' },
  'CWE-415': { title: 'Double Free', severity: 'critical', family: 'uaf' },
  'CWE-476': { title: 'NULL Pointer Dereference', severity: 'medium', family: 'null' },
  'CWE-690': { title: 'Unchecked Return Value to NULL Pointer Dereference', severity: 'medium', family: 'null' },
  'CWE-401': { title: 'Missing Release of Memory (Memory Leak)', severity: 'low', family: 'leak' },
  'CWE-457': { title: 'Use of Uninitialized Variable', severity: 'medium', family: 'uninit' },
  'CWE-798': { title: 'Use of Hard-coded Credentials', severity: 'high', family: 'cred' },
  'CWE-259': { title: 'Use of Hard-coded Password', severity: 'high', family: 'cred' },
  'CWE-321': { title: 'Use of Hard-coded Cryptographic Key', severity: 'high', family: 'cred' },
  'CWE-78': { title: 'OS Command Injection', severity: 'critical', family: 'cmd' },
  'CWE-367': { title: 'Time-of-check Time-of-use Race Condition', severity: 'medium', family: 'race' },
  'CWE-327': { title: 'Use of a Broken or Risky Cryptographic Algorithm', severity: 'medium', family: 'crypto' },
  'CWE-338': { title: 'Use of Cryptographically Weak PRNG', severity: 'medium', family: 'crypto' },
  'CWE-369': { title: 'Divide By Zero', severity: 'medium', family: 'div' },
  'CWE-562': { title: 'Return of Stack Variable Address', severity: 'high', family: 'stack' },
  'CWE-664': { title: 'Improper Control of a Resource', severity: 'low', family: 'res' },
  'CWE-758': { title: 'Reliance on Undefined Behavior', severity: 'medium', family: 'ub' },
}

export const SEVERITY_ORDER = { critical: 4, high: 3, medium: 2, low: 1 }
export const maxSeverity = (a, b) => (SEVERITY_ORDER[a] >= SEVERITY_ORDER[b] ? a : b)

export function normCwe(c) {
  if (c === undefined || c === null || c === '' || c === '0') return null
  const m = String(c).match(/(\d+)/)
  return m ? `CWE-${m[1]}` : null
}
export const cweFamily = (cwe) => CWE_INFO[cwe]?.family || cwe || 'other'
export const cweTitle = (cwe) => CWE_INFO[cwe]?.title || cwe || 'Security weakness'
