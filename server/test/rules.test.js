import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runRules } from '../src/services/scanner/rules.js'
import { applyRuleFix } from '../src/services/repair/rules.js'
import { securityScore } from '../src/services/scanner/score.js'

const fixOf = (code, cwe) => {
  const f = runRules('a.c', code).find((x) => !cwe || x.cwe === cwe)
  assert.ok(f, `rule should detect ${cwe}`)
  return applyRuleFix(f, code)
}

test('strcpy into array -> strncpy + NUL', () => {
  const r = fixOf('#include <string.h>\nvoid f(const char *s) {\n    char b[16];\n    strcpy(b, s);\n}\n', 'CWE-121')
  assert.equal(r.ruleId, 'R-STRCPY')
  assert.match(r.content, /strncpy\(b, s, sizeof\(b\) - 1\);\n\s+b\[sizeof\(b\) - 1\] = '\\0';/)
})

test('strcpy into pointer is NOT rule-fixed (sizeof would be wrong)', () => {
  const code = 'void f(char *d, const char *s) {\n    strcpy(d, s);\n}\n'
  const f = runRules('a.c', code)[0]
  assert.equal(applyRuleFix(f, code), null)
})

test('gets -> fgets with newline strip', () => {
  const r = fixOf('#include <stdio.h>\nint main(void) {\n    char line[64];\n    gets(line);\n    return 0;\n}\n', 'CWE-242')
  assert.match(r.content, /fgets\(line, sizeof\(line\), stdin\);\n\s+line\[strcspn\(line, "\\n"\)\] = '\\0';/)
})

test('format string -> constant "%s"', () => {
  const r = fixOf('void f(const char *m) {\n    printf(m);\n    fprintf(stderr, m);\n}\n', 'CWE-134')
  assert.match(r.content, /printf\("%s", m\)/)
})

test('sprintf -> snprintf', () => {
  const r = fixOf('void f(const char *m) {\n    char o[32];\n    sprintf(o, "x=%s", m);\n}\n', 'CWE-120')
  assert.match(r.content, /snprintf\(o, sizeof\(o\), "x=%s", m\)/)
})

test('malloc(a*b) -> calloc(a, b)', () => {
  const r = fixOf('void *f(unsigned n) {\n    char *p = malloc((uint16_t)(n * 16));\n    return p;\n}\n', 'CWE-190')
  assert.match(r.content, /calloc\(n, 16\)/)
})

test('hard-coded #define secret is removed', () => {
  const r = fixOf('#define API_TOKEN "abcd1234"\n', 'CWE-798')
  assert.doesNotMatch(r.content, /abcd1234/)
  assert.match(r.content, /#ifndef API_TOKEN\n#define API_TOKEN ""\n#endif/)
})

test('use-after-free: free moved after last use', () => {
  const code = 'void f(char *p, int d) {\n    free(p);\n    if (d) {\n        puts(p);\n    }\n    puts("x");\n}\n'
  const r = fixOf(code, 'CWE-416')
  assert.equal(r.ruleId, 'R-UAF-REORDER')
  assert.ok(r.content.indexOf('puts(p)') < r.content.indexOf('free(p)'))
  assert.match(r.content, /p = NULL;/)
})

test('score is monotonic in severity', () => {
  assert.equal(securityScore([]), 100)
  assert.ok(securityScore([{ severity: 'critical' }]) < securityScore([{ severity: 'low' }]))
})
