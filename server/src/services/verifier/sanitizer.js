/** Parse ASan / UBSan reports from stderr into located errors. */
export function parseSanitizer(stderr = '', rc = 0) {
  const errors = []
  const lines = stderr.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    let m = l.match(/ERROR: AddressSanitizer: ([\w-]+)/)
    if (m) {
      const type = m[1]
      let loc = null
      const frames = []
      for (let j = i + 1; j < Math.min(lines.length, i + 60); j++) {
        const f = lines[j].match(/#\d+\s+0x[0-9a-f]+\s+in\s+(\S+)\s+(\S+?):(\d+)(?::\d+)?\s*$/)
        if (f) {
          const file = f[2].replace(/^.*\/(cand|orig|work)\//, '').replace(/^\.\//, '')
          frames.push(`${f[1]} ${file}:${f[3]}`)
          if (!loc && !/^\/usr\/|libsanitizer|asan_|sanitizer_common/.test(f[2]) && !/^__interceptor_|^__asan|^__ubsan/.test(f[1])) loc = { func: f[1], file, line: Number(f[3]) }
        }
        if (/^SUMMARY:/.test(lines[j])) break
      }
      errors.push({ tool: 'asan', type, ...loc, frames: frames.slice(0, 6), message: l.trim() })
      continue
    }
    m = l.match(/^(.*?):(\d+):\d+: runtime error: (.*)$/)
    if (m) {
      errors.push({ tool: 'ubsan', type: `ubsan:${m[3].replace(/0x[0-9a-f]+/gi, 'ADDR').replace(/-?\d+/g, 'N').split(/\s+/).slice(0, 5).join(' ')}`, file: m[1].replace(/^.*\/(cand|orig|work)\//, '').replace(/^\.\//, ''), line: Number(m[2]), message: m[3] })
    }
  }
  const crash = stderr.match(/\*\*\* (buffer overflow detected|stack smashing detected|double free or corruption[^*]*|free\(\): [^*]+|malloc\(\): [^*]+) \*\*\*/)
  if (!errors.length && crash) errors.push({ tool: 'glibc', type: crash[1].trim().replace(/\s+/g, '-'), message: crash[0] })
  if (!errors.length && rc === 139) errors.push({ tool: 'signal', type: 'SIGSEGV', message: 'process crashed with SIGSEGV' })
  if (!errors.length && (rc === 86 || rc === 87)) errors.push({ tool: rc === 86 ? 'asan' : 'ubsan', type: 'unknown', message: 'sanitizer exit code without parsable report' })
  return errors
}

export const errorKey = (e) => `${e.file || '?'}|${e.func || '?'}|${e.type}`
