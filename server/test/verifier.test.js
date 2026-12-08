/** The verifier must reject bad patches (needs gcc in PATH; uses the local sandbox). */
import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'

process.env.STORAGE_DIR = await fs.mkdtemp(path.join(os.tmpdir(), 'shield-test-'))
process.env.SANDBOX_MODE = 'local'
const { verifyCandidate } = await import('../src/services/verifier/index.js')


const SRC = `#include <stdio.h>
#include <string.h>

void greet(const char *name) {
    char buf[16];
    strcpy(buf, name);
    printf("hello %s\\n", buf);
}

int main(int argc, char **argv) {
    greet(argc > 1 ? argv[1] : "world");
    return 0;
}
`
const finding = { line: 6, cwe: 'CWE-121', function: 'greet', snippet: 'strcpy(buf, name);', file: 'main.c' }
const project = { _id: 'unit-verify' }

let root
before(async () => {
  // a snapshot directory, as checkout() produces (originalRoot === beforeRoot before any fix)
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'shield-src-'))
  await fs.writeFile(path.join(root, 'main.c'), SRC)
})

const run = (candidateContent) => verifyCandidate({ project, finding, file: 'main.c', beforeContent: SRC, candidateContent, originalRoot: root, beforeRoot: root })

test('good patch passes all checks', async () => {
  const v = await run(SRC.replace('strcpy(buf, name);', "strncpy(buf, name, sizeof(buf) - 1);\n    buf[sizeof(buf) - 1] = '\\0';"))
  assert.equal(v.passed, true, v.feedback)
  assert.equal(v.harness, 'main')
  assert.equal(v.steps.functional.status, 'pass')
  assert.ok(v.steps.sanitizer.metrics.reproduced >= 1, 'long-arg probe reproduces the overflow on the original')
})

test('patch that does not compile is rejected', async () => {
  const v = await run(SRC.replace('strcpy(buf, name);', 'strncpy(buf, name, sizeof(buf) - 1)'))
  assert.equal(v.passed, false)
  assert.equal(v.failedStep, 'compile')
})

test('patch that changes behaviour is rejected (functional equivalence)', async () => {
  const v = await run(SRC.replace('strcpy(buf, name);', 'snprintf(buf, sizeof(buf), "%s", name);').replace('hello %s', 'hi %s'))
  assert.equal(v.passed, false)
  assert.equal(v.steps.functional.status, 'fail')
})

test('non-fix is rejected (sanitizer + static rescan)', async () => {
  const v = await run(SRC.replace('strcpy(buf, name);', 'strcpy(buf, name); /* fixed */'))
  assert.equal(v.passed, false)
  assert.equal(v.steps.staticRescan.status, 'fail')
  assert.equal(v.steps.sanitizer.status, 'fail')
})
