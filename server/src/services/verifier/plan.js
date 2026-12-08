/**
 * Decide how a project is built and exercised during verification:
 *  - manifest     : shieldai.json provides build settings + test vectors (valid / exploit)
 *  - main         : project has main(); auto-generated args/stdin seeds
 *  - auto-harness : no main(); a harness calls the patched function with generated inputs
 *  - compile-only : nothing runnable could be derived
 */
import path from 'node:path'
import { findFunctions } from '../../utils/cparse.js'
import { config } from '../../config.js'

const A = (n) => 'A'.repeat(n)

export function globToRegex(g) {
  const esc = g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/?/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\u0000/g, '(?:.*/)?')
  return new RegExp(`^${esc}$`)
}

const AUTO_MAIN_TESTS = [
  { name: 'no input', args: [], stdin: '' },
  { name: 'benign arg', args: ['sensor-01'], stdin: '' },
  { name: 'numeric arg', args: ['42'], stdin: '42\n' },
  { name: 'benign stdin', args: [], stdin: 'temperature=21.5\nhumidity=40\n' },
  { name: 'long arg (overflow probe)', args: [A(300)], stdin: '' },
  { name: 'long stdin (overflow probe)', args: [], stdin: `${A(600)}\n` },
  { name: 'format-string probe', args: ['%x%x%x%x%n%s'], stdin: '%x%x%x%n\n' },
  { name: 'negative / huge integer probe', args: ['-1', '4294967297'], stdin: '-1\n' },
]

/** Build plan for one project tree (same plan applied to original and candidate trees). */
export function buildPlan({ files, mainFiles = [], manifest, targetFile, targetContent, targetLine }) {
  const all = files
  const cpp = (manifest?.build?.language || '').toLowerCase() === 'cpp' || all.some((f) => /\.(cpp|cc|cxx|ino)$/i.test(f))
  let sources = all.filter((f) => /\.(c|cpp|cc|cxx|ino)$/i.test(f))
  if (manifest?.build?.sources?.length) {
    const res = manifest.build.sources.map(globToRegex)
    sources = sources.filter((f) => res.some((r) => r.test(f)))
  }
  const headerDirs = [...new Set(all.filter((f) => /\.(h|hh|hpp|hxx)$/i.test(f)).map((f) => path.dirname(f)))]
  const includes = manifest?.build?.includes?.length ? manifest.build.includes : headerDirs.length ? headerDirs : ['.']
  const flags = (manifest?.build?.flags || [cpp ? '-std=gnu++17' : '-std=gnu11']).filter((f) => /^-(std=|D|I|f(no-)?[\w-]+$|m[\w=-]+$)/.test(f))
  const libs = (manifest?.build?.libs || ['-lm']).filter((f) => /^-l[\w+.-]+$/.test(f))
  const cc = cpp ? 'g++' : 'gcc'
  const base = { cc, sources, includes, flags, libs, cpp }

  if (manifest?.tests?.length) {
    return {
      ...base,
      mode: 'manifest',
      tests: manifest.tests.map((t, i) => ({ id: i, name: t.name || `test ${i + 1}`, kind: t.kind === 'exploit' ? 'exploit' : 'valid', args: (t.args || []).map(String), stdin: t.stdin || '', targets: t.targets || [] })),
      timeoutSec: config.sandbox.testTimeoutSec,
    }
  }
  if (mainFiles.some((f) => sources.includes(f))) {
    return { ...base, mode: 'main', tests: AUTO_MAIN_TESTS.map((t, i) => ({ id: i, kind: 'auto', ...t })), timeoutSec: config.sandbox.testTimeoutSec }
  }
  const harness = targetContent && /\.(c|cpp|cc|cxx)$/i.test(targetFile) ? makeHarness(targetFile, targetContent, targetLine, cpp) : null
  if (harness) {
    return {
      ...base,
      mode: 'auto-harness',
      harness,
      harnessKey: `${targetFile}:${harness.fn}`,
      sources: [...sources.filter((f) => f !== targetFile), '__shield_harness.c' + (cpp ? 'pp' : '')],
      tests: harness.tests,
      timeoutSec: config.sandbox.testTimeoutSec,
    }
  }
  return { ...base, mode: 'compile-only', tests: [] }
}

// ----------------------------------------------------------------- auto-harness
const INT_T = /^(?:const\s+)?(?:unsigned\s+|signed\s+)?(?:int|short|long|long\s+long|char|size_t|ssize_t|u?int(?:8|16|32|64)_t|uint|u8|u16|u32|bool|_Bool)$/
const BUF_T = /^(?:const\s+)?(?:unsigned\s+|signed\s+)?(?:char|uint8_t|int8_t|u8|void|byte)\s*\*$/
const STRUCT_PTR_T = /^(?:const\s+)?(?:struct\s+)?([A-Za-z_]\w*)\s*\*$/

function parseParams(params) {
  if (!params || params.trim() === 'void') return []
  return params.split(',').map((p) => {
    const s = p.trim().replace(/\s*\[\s*\w*\s*\]$/, '')
    const isArr = /\[\s*\w*\s*\]$/.test(p.trim())
    const m = s.match(/^(.*?)([A-Za-z_]\w*)$/)
    let type = (m ? m[1] : s).replace(/\s+/g, ' ').replace(/\s*\*\s*/g, '*').trim()
    if (isArr) type += '*'
    return { type, name: m ? m[2] : '' }
  })
}

const BENIGN_STR = ['sensor-01', 'temp=21.5', '']
const EXPLOIT_STR = [A(512), '%x%x%x%x%n%s', A(65)]
const BENIGN_INT = ['1', '8', '0']
const EXPLOIT_INT = ['4096', '-1', '65535']

export function makeHarness(file, content, line, cpp) {
  const fns = findFunctions(content)
  const fn = fns.find((f) => line >= f.startLine && line <= f.endLine)
  if (!fn || fn.name === 'main' || fn.name.includes('::')) return null
  const params = parseParams(fn.params)
  const decl = []
  const callArgs = []
  let argi = 1
  for (let i = 0; i < params.length; i++) {
    const t = params[i].type
    if (BUF_T.test(t)) {
      const next = params[i + 1]
      decl.push(`  size_t len${i} = strlen(argv[${argi}]);`, `  char *p${i} = (char *)malloc(len${i} + 1);`, `  memcpy(p${i}, argv[${argi}], len${i} + 1);`)
      callArgs.push(`(${t})p${i}`)
      argi++
      if (next && INT_T.test(next.type) && /len|size|sz|count|^n$|num/i.test(next.name)) {
        callArgs.push(`(${next.type})len${i}`)
        i++
      }
    } else if (INT_T.test(t)) {
      decl.push(`  long long v${i} = strtoll(argv[${argi}], NULL, 0);`)
      callArgs.push(`(${t})v${i}`)
      argi++
    } else if (STRUCT_PTR_T.test(t)) {
      const T = t.replace(/\*$/, '').replace(/^const\s+/, '').trim()
      decl.push(`  ${T} *s${i} = (${T} *)calloc(1, sizeof(${T}));`)
      callArgs.push(`s${i}`)
    } else {
      return null
    }
  }
  const nArgs = argi - 1
  const ret = fn.returnType.replace(/\b(static|inline|extern)\b/g, '').trim()
  let call = `${fn.name}(${callArgs.join(', ')});`
  let print = ''
  if (ret && ret !== 'void') {
    if (ret.includes('*')) {
      call = `const void *r = (const void *)${call}`
      print = '  printf("ret=%s\\n", r ? "non-null" : "null");'
    } else if (INT_T.test(ret) || /^(float|double)$/.test(ret)) {
      call = `long long r = (long long)${call}`
      print = '  printf("ret=%lld\\n", r);'
    } else call = `(void)${call}`
  }
  const src = `/* auto-generated by IoT ShieldAI verification */
#define main shield_orig_main
#include "${file}"
#undef main
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
int main(int argc, char **argv) {
  if (argc < ${nArgs + 1}) return 2;
${decl.join('\n')}
  ${call}
${print}
  fflush(stdout);
  return 0;
}
`
  // test vectors: param-typed values
  const kinds = params.map((p) => (BUF_T.test(p.type) ? 's' : INT_T.test(p.type) ? 'i' : 'x'))
  const argKinds = []
  for (let i = 0; i < kinds.length; i++) {
    if (kinds[i] === 's') {
      argKinds.push('s')
      if (kinds[i + 1] === 'i' && /len|size|sz|count|^n$|num/i.test(params[i + 1].name)) i++
    } else if (kinds[i] === 'i') argKinds.push('i')
  }
  const tests = []
  for (let k = 0; k < 3; k++) tests.push({ name: `benign #${k + 1}`, kind: 'auto', args: argKinds.map((t) => (t === 's' ? BENIGN_STR[k] : BENIGN_INT[k])), stdin: '' })
  for (let k = 0; k < 3; k++) tests.push({ name: `fuzz probe #${k + 1}`, kind: 'auto', args: argKinds.map((t) => (t === 's' ? EXPLOIT_STR[k] : EXPLOIT_INT[k])), stdin: '' })
  return { fn: fn.name, source: src, tests: tests.map((t, i) => ({ id: i, ...t })) }
}
