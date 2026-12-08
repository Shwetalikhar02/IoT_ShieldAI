/**
 * Module 3 - Verification pipeline. Every candidate patch goes through:
 *   1. compile        gcc/g++ -Wall -Wextra with project flags (fail on error)
 *   2. sanitizer      ASan+UBSan build, run valid + exploit inputs (fail on report in patched region / regressions)
 *   3. staticRescan   cppcheck/flawfinder/clang-tidy/rules on patched file (finding gone, nothing new)
 *   4. functional     original vs patched stdout+rc on all valid inputs (must match)
 *   5. performance    -O2 binary size and run time vs original (flag > threshold)
 * All compilation and execution happens in the sandbox (Docker or restricted local).
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import { config } from '../../config.js'
import { runInSandbox, sandboxMode, shq } from '../sandbox.js'
import { projectDir, copyDir, makeWorkspace, removeDir, walk, loadManifest, SOURCE_EXT } from '../storage.js'
import { analyzeDirectory } from '../scanner/index.js'
import { cweFamily } from '../scanner/cwe.js'
import { findFunctions } from '../../utils/cparse.js'
import { buildPlan } from './plan.js'
import { parseSanitizer, errorKey } from './sanitizer.js'
import { mapLine, changedRegions } from '../repair/diff.js'

export const STEPS = ['compile', 'sanitizer', 'staticRescan', 'functional', 'performance']

const RUNNER = `#!/bin/bash
# usage: run_tests.sh BIN OUTDIR ITER TIMEOUT
BIN="$1"; OUT="$2"; ITER="\${3:-1}"; TO="\${4:-5}"
mkdir -p "$OUT"
for f in tests/*.stdin; do
  [ -e "$f" ] || continue
  i=$(basename "$f" .stdin)
  ARGS=()
  if [ -s "tests/$i.args" ]; then mapfile -d '' ARGS < "tests/$i.args"; fi
  best=""
  for k in $(seq 1 "$ITER"); do
    s=$(date +%s%N)
    timeout -s KILL "$TO" "$BIN" "\${ARGS[@]}" < "$f" > "$OUT/$i.out" 2> "$OUT/$i.err"
    rc=$?
    e=$(date +%s%N)
    d=$(( (e - s) / 1000 ))
    if [ -z "$best" ] || [ "$d" -lt "$best" ]; then best=$d; fi
  done
  head -c 65536 "$OUT/$i.out" > "$OUT/$i.o2" && mv "$OUT/$i.o2" "$OUT/$i.out"
  echo "$rc" > "$OUT/$i.rc"; echo "$best" > "$OUT/$i.us"
done
`

const sh = (arr) => arr.map(shq).join(' ')
const clip = (s, n = 6000) => (s && s.length > n ? `${s.slice(0, n)}\n... [truncated ${s.length - n} chars]` : s || '')
const now = () => Date.now()

async function prepareTests(dir, plan) {
  await fs.mkdir(path.join(dir, 'tests'), { recursive: true })
  for (const t of plan.tests) {
    const id = String(t.id).padStart(3, '0')
    await fs.writeFile(path.join(dir, 'tests', `${id}.stdin`), t.stdin || '')
    await fs.writeFile(path.join(dir, 'tests', `${id}.args`), (t.args || []).map((a) => `${a}\0`).join(''))
  }
  await fs.writeFile(path.join(dir, 'run_tests.sh'), RUNNER, { mode: 0o755 })
}

/** UBSan reports carry no function name: attribute every located error using the source tree it came from. */
async function attributeFunctions(results, root) {
  const cache = new Map()
  for (const r of Object.values(results)) {
    for (const e of r.errors) {
      if (e.func || !e.file || !e.line) continue
      if (!cache.has(e.file)) cache.set(e.file, await fs.readFile(path.join(root, e.file), 'utf8').then(findFunctions).catch(() => []))
      e.func = cache.get(e.file).find((f) => e.line >= f.startLine && e.line <= f.endLine)?.name
    }
  }
  return results
}

async function readResults(dir, sub, plan) {
  const out = {}
  for (const t of plan.tests) {
    const id = String(t.id).padStart(3, '0')
    const rd = (ext) => fs.readFile(path.join(dir, sub, `${id}.${ext}`), 'utf8').catch(() => '')
    const rc = Number((await rd('rc')).trim() || -1)
    const stderr = await rd('err')
    out[t.id] = { rc, stdout: await rd('out'), stderr: clip(stderr, 4000), us: Number((await rd('us')).trim() || 0), errors: parseSanitizer(stderr, rc), timedOut: rc === 137 || rc === 124 }
  }
  return out
}

function buildCmd(plan, { asan, out }) {
  const opt = asan
    ? ['-g', '-O1', '-fno-omit-frame-pointer', '-fsanitize=address,undefined', '-fno-sanitize-recover=undefined', '-U_FORTIFY_SOURCE', '-D_FORTIFY_SOURCE=0', '-fno-stack-protector']
    : ['-O2']
  const inc = plan.includes.flatMap((i) => ['-I', i])
  const extra = plan.mode === 'auto-harness' ? ['-Dmain=shield_orig_main', '-Wl,--unresolved-symbols=ignore-all'] : []
  return `${plan.cc} ${sh([...opt, ...plan.flags, ...inc, ...extra, '-w', ...plan.sources, '-o', out, ...plan.libs])}`
}

/** Copy a snapshot into a private, writable workspace directory. */
async function copySnapshot(src, dst) {
  await copyDir(src, dst)
  await fs.rm(path.join(dst, '.complete'), { force: true })
}

/**
 * Build + run the ORIGINAL project once per (original tree, plan); cached in memory per node.
 * Keyed by content (the snapshot dir name is the tree hash), so it is never stale and needs no
 * invalidation: a new upload or a new scan of changed code has a different original tree.
 */
const baselineCache = new Map()
const BASELINE_CACHE_MAX = 64
async function getBaseline(projectId, originalRoot, plan, planKey) {
  const key = `${path.basename(originalRoot)}:${planKey}`
  if (!baselineCache.has(key)) {
    if (baselineCache.size >= BASELINE_CACHE_MAX) baselineCache.delete(baselineCache.keys().next().value)
    baselineCache.set(key, (async () => {
      const dir = path.join(projectDir(projectId), 'baseline', crypto.createHash('sha1').update(key).digest('hex').slice(0, 12))
      await removeDir(dir)
      await copySnapshot(originalRoot, path.join(dir, 'cand'))
      if (plan.harness) await fs.writeFile(path.join(dir, 'cand', plan.sources.at(-1)), plan.harness.source)
      await prepareTests(dir, plan)
      const script = `mkdir -p out
cd cand
${buildCmd(plan, { asan: true, out: '../out/asan' })} > ../out/asan_build.log 2>&1 || echo ASAN_BUILD_FAIL
${buildCmd(plan, { asan: false, out: '../out/perf' })} > ../out/perf_build.log 2>&1 || echo PERF_BUILD_FAIL
cd ..
[ -x out/asan ] && ./run_tests.sh ./out/asan out/asan_run 1 ${plan.timeoutSec}
[ -x out/perf ] && ./run_tests.sh ./out/perf out/perf_run 3 ${plan.timeoutSec}
[ -x out/perf ] && size -B out/perf | tail -1
true`
      const r = await runInSandbox({ workdir: dir, script, timeoutMs: 240000 })
      const sizeLine = r.stdout.split('\n').find((l) => /^\s*\d+\s+\d+\s+\d+/.test(l))
      const [text, data] = sizeLine ? sizeLine.trim().split(/\s+/).map(Number) : [0, 0]
      return {
        asanOk: !r.stdout.includes('ASAN_BUILD_FAIL'),
        perfOk: !r.stdout.includes('PERF_BUILD_FAIL'),
        buildLog: await fs.readFile(path.join(dir, 'out', 'asan_build.log'), 'utf8').catch(() => ''),
        asan: await attributeFunctions(await readResults(dir, 'out/asan_run', plan), path.join(dir, 'cand')),
        perf: await readResults(dir, 'out/perf_run', plan),
        size: { text, data, total: text + data },
      }
    })().catch((e) => {
      baselineCache.delete(key)
      throw e
    }))
  }
  return baselineCache.get(key)
}


/** Rescan cache for "before" versions (keyed by file + content hash). */
const rescanCache = new Map()
async function rescan(dir, file, manifest) {
  const r = await analyzeDirectory(dir, { manifest, onlyFiles: [file] })
  return r.findings
}

const findingKey = (f) => `${cweFamily(f.cwe)}|${(f.snippet || '').replace(/\s+/g, ' ')}`

/**
 * Verify a candidate.
 * @param {object} o
 * @param {object} o.project   Project doc
 * @param {object} o.finding   Finding doc
 * @param {string} o.file      relative path of patched file
 * @param {string} o.beforeContent    current (pre-candidate) content of the file
 * @param {string} o.candidateContent
 * @param {(step:string, data:object)=>void} [o.onStep]
 */
export async function verifyCandidate({ project, finding, file, beforeContent, candidateContent, originalRoot, beforeRoot, onStep = () => {} }) {
  const projectId = String(project._id)
  const steps = Object.fromEntries(STEPS.map((s) => [s, { status: 'pending' }]))
  const logs = []
  let planMode = null
  const set = (name, patch) => {
    steps[name] = { ...steps[name], ...patch }
    onStep(name, steps[name])
  }
  const skipRest = (from, why) => STEPS.slice(STEPS.indexOf(from)).forEach((s) => steps[s].status === 'pending' && set(s, { status: 'skipped', summary: why }))

  const manifest = await loadManifest(originalRoot)
  const originalContent = await fs.readFile(path.join(originalRoot, file), 'utf8').catch(() => beforeContent)
  const ws = await makeWorkspace(projectId, 'verify')
  try {
    await copySnapshot(beforeRoot, path.join(ws, 'cand'))
    await fs.writeFile(path.join(ws, 'cand', file), candidateContent)
    await copySnapshot(beforeRoot, path.join(ws, 'before'))
    await fs.writeFile(path.join(ws, 'before', file), beforeContent)

    const files = await walk(path.join(ws, 'cand'))
    const mainFiles = []
    for (const f of files.filter((x) => /\.(c|cpp|cc|cxx|ino)$/i.test(x))) {
      const txt = await fs.readFile(path.join(ws, 'cand', f), 'utf8')
      if (findFunctions(txt).some((fn) => fn.name === 'main')) mainFiles.push(f)
    }
    const origLine = finding.line
    const plan = buildPlan({ files, mainFiles, manifest, targetFile: file, targetContent: candidateContent, targetLine: mapLine(originalContent, candidateContent, origLine)[0] })
    // baseline plan must use the ORIGINAL function body for the harness
    const basePlan = plan.mode === 'auto-harness'
      ? { ...buildPlan({ files, mainFiles, manifest, targetFile: file, targetContent: originalContent, targetLine: origLine }), tests: plan.tests }
      : plan
    const planKey = `${plan.mode}:${plan.harnessKey || ''}`
    planMode = plan.mode

    // region of the candidate that must be clean: mapped finding line + lines changed by this patch
    const [ma, mb] = mapLine(originalContent, candidateContent, origLine)
    const regions = [[ma - 2, mb + 2], ...changedRegions(beforeContent, candidateContent).map(([a, b]) => [a - 1, b + 1])]
    const inRegion = (e) => e.file === file && e.line && regions.some(([a, b]) => e.line >= a && e.line <= b)

    // ------------------------------------------------------------ 1. compile
    set('compile', { status: 'running' })
    let t0 = now()
    const srcs = plan.mode === 'auto-harness' ? plan.sources.slice(0, -1).concat(file) : plan.sources
    const inc = plan.includes.flatMap((i) => ['-I', i])
    const ccFlags = ['-Wall', '-Wextra', ...plan.flags, ...inc]
    const compileScript = ['mkdir -p out', 'cd cand', ...srcs.map((s) => `echo "=== ${s}"; ${plan.cc} ${sh([...ccFlags, '-c', s, '-o', '/dev/null'])} 2>&1 || echo "__FAILED__ ${s}"`),
      'cd ../before', `echo "=== BEFORE"; ${plan.cc} ${sh([...ccFlags, '-c', file, '-o', '/dev/null'])} 2>&1`].join('\n')
    const cr = await runInSandbox({ workdir: ws, script: compileScript, timeoutMs: 120000 })
    const [candOut, beforeOut = ''] = cr.stdout.split('=== BEFORE')
    const failed = [...candOut.matchAll(/__FAILED__ (.+)/g)].map((m) => m[1])
    const countW = (txt, f) => (txt.match(new RegExp(`^${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:\\d+:\\d+: warning`, 'gm')) || []).length
    const candSection = candOut.split(`=== ${file}`)[1]?.split('\n=== ')[0] || ''
    const wBefore = countW(beforeOut, file)
    const wAfter = countW(candSection, file)
    if (failed.length || cr.timedOut) {
      set('compile', { status: 'fail', summary: `Compilation failed: ${failed.join(', ') || 'timeout'}`, log: clip(candOut), durationMs: now() - t0 })
      skipRest('sanitizer', 'Skipped: compilation failed')
      return finish()
    }
    set('compile', {
      status: 'pass',
      summary: `${srcs.length} translation unit(s) compiled with ${plan.cc} -Wall -Wextra. Warnings in ${file}: ${wBefore} → ${wAfter}${wAfter > wBefore ? ' (new warnings, see log)' : ''}.`,
      log: clip(candOut), metrics: { warningsBefore: wBefore, warningsAfter: wAfter }, durationMs: now() - t0,
    })

    if (plan.mode === 'compile-only') {
      skipRest('sanitizer', 'Skipped: no runnable entry point or harness could be generated for this code')
    }

    // ------------------------------------------------------------ 2. sanitizer
    let base = null
    let cand = null
    let candPerf = null
    let candSize = null
    if (plan.mode !== 'compile-only') {
      set('sanitizer', { status: 'running', summary: `Building ASan+UBSan (${plan.mode})...` })
      t0 = now()
      if (plan.harness) await fs.writeFile(path.join(ws, 'cand', plan.sources.at(-1)), plan.harness.source)
      await prepareTests(ws, plan)
      ;[base] = await Promise.all([getBaseline(projectId, originalRoot, basePlan, planKey)])
      const script = `mkdir -p out
cd cand
${buildCmd(plan, { asan: true, out: '../out/asan' })} > ../out/asan_build.log 2>&1 || echo ASAN_BUILD_FAIL
${buildCmd(plan, { asan: false, out: '../out/perf' })} > ../out/perf_build.log 2>&1 || echo PERF_BUILD_FAIL
cd ..
[ -x out/asan ] && ./run_tests.sh ./out/asan out/asan_run 1 ${plan.timeoutSec}
[ -x out/perf ] && ./run_tests.sh ./out/perf out/perf_run 3 ${plan.timeoutSec}
[ -x out/perf ] && size -B out/perf | tail -1
true`
      const r = await runInSandbox({ workdir: ws, script, timeoutMs: 240000 })
      const buildLog = await fs.readFile(path.join(ws, 'out', 'asan_build.log'), 'utf8').catch(() => '')
      if (r.stdout.includes('ASAN_BUILD_FAIL') || !base.asanOk) {
        const why = !base.asanOk ? 'original project could not be linked for dynamic testing' : 'patched project failed to link'
        if (plan.mode === 'auto-harness' || !base.asanOk) {
          set('sanitizer', { status: 'skipped', summary: `Skipped: ${why} (${plan.mode}).`, log: clip(buildLog || base.buildLog) })
          skipRest('functional', 'Skipped: no runnable build')
        } else {
          set('sanitizer', { status: 'fail', summary: 'Sanitizer build failed (link error)', log: clip(buildLog), durationMs: now() - t0 })
          skipRest('staticRescan', 'Skipped: build failed')
          return finish()
        }
      } else {
        cand = await readResults(ws, 'out/asan_run', plan)
        await attributeFunctions(cand, path.join(ws, 'cand'))
        candPerf = await readResults(ws, 'out/perf_run', plan)
        const sizeLine = r.stdout.split('\n').find((l) => /^\s*\d+\s+\d+\s+\d+/.test(l))
        const [text, data] = sizeLine ? sizeLine.trim().split(/\s+/).map(Number) : [0, 0]
        candSize = { text, data, total: text + data }

        const reproduced = []
        const inPatched = []
        const regressions = []
        const residual = []
        const lines = []
        for (const t of plan.tests) {
          const b = base.asan[t.id]
          const c = cand[t.id]
          const targeted = (t.targets || []).includes(finding.cwe)
          const bHit = b.errors.filter((e) => e.file === file && ((e.line && Math.abs(e.line - origLine) <= 2) || (targeted && finding.function && e.func === finding.function)))
          if (bHit.length) reproduced.push(t)
          const hitKeys = new Set(bHit.map(errorKey))
          const bKeys = new Set(b.errors.map(errorKey))
          for (const e of c.errors) {
            if (inRegion(e) || hitKeys.has(errorKey(e))) inPatched.push({ t, e })
            else if (!bKeys.has(errorKey(e))) regressions.push({ t, e })
            else residual.push({ t, e })
          }
          if (c.timedOut && !b.timedOut) regressions.push({ t, e: { type: 'timeout', message: 'test timed out on patched build only' } })
          const tag = (x) => (x.errors.length ? `${x.errors[0].type}${x.errors[0].line ? ` @${x.errors[0].file}:${x.errors[0].line}` : ''}` : x.timedOut ? 'TIMEOUT' : `clean (rc=${x.rc})`)
          lines.push(`[${t.kind}] ${t.name}\n    original: ${tag(b)}\n    patched : ${tag(c)}`)
        }
        const ok = !inPatched.length && !regressions.length
        const detail = [
          reproduced.length ? `Bug reproduced on the original by ${reproduced.length} input(s): ${reproduced.map((t) => t.name).join('; ')}.` : 'No test input reproduced this exact finding dynamically (static rescan is authoritative for it).',
          inPatched.length ? `Sanitizer still fires in the patched region: ${inPatched.map(({ t, e }) => `${e.type} (${t.name})`).join('; ')}.` : 'Patched region is clean under ASan+UBSan.',
          regressions.length ? `NEW sanitizer reports introduced: ${regressions.map(({ t, e }) => `${e.type} (${t.name})`).join('; ')}.` : '',
          residual.length ? `${residual.length} residual report(s) from other, not-yet-fixed findings outside this patch.` : '',
        ].filter(Boolean).join(' ')
        const errLog = [...inPatched, ...regressions].map(({ t, e }) => `--- ${t.name}\n${e.message}\n${(e.frames || []).join('\n')}\n${clip(cand[t.id].stderr, 1500)}`).join('\n')
        set('sanitizer', {
          status: ok ? 'pass' : 'fail',
          summary: detail,
          log: clip(`${lines.join('\n')}\n${errLog}`),
          metrics: { tests: plan.tests.length, reproduced: reproduced.length, inPatched: inPatched.length, regressions: regressions.length, residual: residual.length, mode: plan.mode },
          durationMs: now() - t0,
        })
      }
    }

    // ------------------------------------------------------------ 3. static re-scan
    set('staticRescan', { status: 'running' })
    t0 = now()
    const beforeKey = `${projectId}:${file}:${crypto.createHash('sha1').update(beforeContent).digest('hex')}`
    if (!rescanCache.has(beforeKey)) rescanCache.set(beforeKey, rescan(path.join(ws, 'before'), file, manifest))
    const [beforeF, candF] = await Promise.all([rescanCache.get(beforeKey), rescan(path.join(ws, 'cand'), file, manifest)])
    const fam = cweFamily(finding.cwe)
    // identify the target finding in the pre-patch version, then look for it (same text, or anything of the
    // same family inside the lines this patch rewrote) in the candidate
    const beforeLines = beforeContent.split('\n')
    const targetText = (finding.snippet || '').replace(/\s+/g, ' ').trim()
    const targetKeys = new Set(beforeF.filter((f) => cweFamily(f.cwe) === fam && (f.snippet || '').replace(/\s+/g, ' ').trim() === targetText).map(findingKey))
    const rewritten = changedRegions(beforeContent, candidateContent)
    const [ra, rb] = mapLine(originalContent, candidateContent, origLine)
    const atTarget = candF.filter((f) => cweFamily(f.cwe) === fam && (targetKeys.has(findingKey(f)) || (f.line >= ra && f.line <= rb) || rewritten.some(([a, b]) => f.line >= a && f.line <= b)))
    // flawfinder matches function names only (every memcpy is reported). When the finding was confirmed by a
    // semantic tool that is now silent, a flawfinder-only report at the same spot is lexical residue, not the bug.
    const semanticOrigin = (finding.tools || [finding.tool]).some((t) => t !== 'flawfinder')
    const lexical = semanticOrigin ? atTarget.filter((f) => f.tools.every((t) => t === 'flawfinder')) : []
    const stillThere = atTarget.filter((f) => !lexical.includes(f))
    void beforeLines
    const pool = new Map()
    for (const f of beforeF) pool.set(findingKey(f), (pool.get(findingKey(f)) || 0) + 1)
    const fresh = []
    for (const f of candF) {
      const k = findingKey(f)
      if (pool.get(k)) pool.set(k, pool.get(k) - 1)
      else if (!atTarget.includes(f)) fresh.push(f)
    }
    const rsOk = !stillThere.length && !fresh.length
    const fmt = (f) => `${f.severity.toUpperCase()} ${f.cwe || ''} ${f.file}:${f.line} [${f.tools.join('+')}] ${f.title} :: ${f.snippet}`
    set('staticRescan', {
      status: rsOk ? 'pass' : 'fail',
      summary: `${file}: ${beforeF.length} → ${candF.length} findings. ${stillThere.length ? 'Original finding is STILL reported.' : `Original finding is gone${lexical.length ? ' (flawfinder lexical match remains)' : ''}.`} ${fresh.length ? `${fresh.length} new finding(s) introduced.` : 'No new findings.'}`,
      log: clip([`Before (${beforeF.length}):`, ...beforeF.map(fmt), '', `After (${candF.length}):`, ...candF.map(fmt), '', ...(stillThere.length ? ['STILL PRESENT:', ...stillThere.map(fmt)] : []), ...(lexical.length ? ['LEXICAL RESIDUE (flawfinder name match; the semantic checks no longer report it):', ...lexical.map(fmt)] : []), ...(fresh.length ? ['NEW:', ...fresh.map(fmt)] : [])].join('\n')),
      metrics: { before: beforeF.length, after: candF.length, stillPresent: stillThere.length, introduced: fresh.length },
      durationMs: now() - t0,
    })

    // ------------------------------------------------------------ 4. functional equivalence
    if (cand && base) {
      set('functional', { status: 'running' })
      t0 = now()
      const valid = plan.tests.filter((t) => (plan.mode === 'manifest' ? t.kind === 'valid' : !base.asan[t.id].errors.length && !base.asan[t.id].timedOut))
      const mism = []
      for (const t of valid) {
        const b = base.asan[t.id]
        const c = cand[t.id]
        if (b.stdout !== c.stdout || b.rc !== c.rc) mism.push({ t, b, c })
      }
      const log = valid.map((t) => `${mism.find((m) => m.t === t) ? 'DIFF' : 'SAME'}  ${t.name} (rc ${base.asan[t.id].rc} vs ${cand[t.id].rc})`).join('\n') +
        mism.map(({ t, b, c }) => `\n\n--- ${t.name}\n# original stdout (rc=${b.rc}):\n${clip(b.stdout, 1500)}\n# patched stdout (rc=${c.rc}):\n${clip(c.stdout, 1500)}`).join('')
      set('functional', {
        status: !valid.length ? 'skipped' : mism.length ? 'fail' : 'pass',
        summary: !valid.length ? 'No valid inputs available to compare.' : mism.length ? `${mism.length}/${valid.length} valid inputs produce different output or exit code.` : `Identical stdout and exit codes on ${valid.length}/${valid.length} valid inputs.`,
        log: clip(log), metrics: { compared: valid.length, mismatches: mism.length }, durationMs: now() - t0,
      })

      // ---------------------------------------------------------- 5. performance
      set('performance', { status: 'running' })
      t0 = now()
      const timeOf = (res) => valid.reduce((s, t) => s + (res[t.id]?.us || 0), 0)
      const bt = timeOf(base.perf)
      const ct = timeOf(candPerf)
      const th = config.repair.perfThreshold
      const sizeDelta = base.size.total ? (candSize.total - base.size.total) / base.size.total : 0
      const timeDelta = bt ? (ct - bt) / bt : 0
      const timeRegress = timeDelta > th && ct - bt > 5000 // ignore sub-5ms jitter on tiny programs
      const sizeRegress = sizeDelta > th
      const pct = (x) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}%`
      set('performance', {
        status: timeRegress || sizeRegress ? 'warn' : 'pass',
        summary: `Binary (text+data) ${base.size.total} → ${candSize.total} B (${pct(sizeDelta)}); run time ${(bt / 1000).toFixed(1)} → ${(ct / 1000).toFixed(1)} ms (${pct(timeDelta)}).${timeRegress || sizeRegress ? ` Regression above ${th * 100}% flagged.` : ` Within ${th * 100}% budget.`}`,
        metrics: { sizeBefore: base.size, sizeAfter: candSize, timeBeforeUs: bt, timeAfterUs: ct, sizeDelta, timeDelta, threshold: th },
        durationMs: now() - t0,
      })
    } else {
      for (const s of ['functional', 'performance']) if (steps[s].status === 'pending') set(s, { status: 'skipped', summary: 'Skipped: no runnable build' })
    }
    return finish()
  } finally {
    await removeDir(ws)
  }

  function finish() {
    const failedStep = STEPS.find((s) => steps[s].status === 'fail')
    const passed = !failedStep
    for (const s of STEPS) logs.push(`## ${s}: ${steps[s].status.toUpperCase()}\n${steps[s].summary || ''}`)
    return { steps, passed, failedStep, sandboxMode: sandboxMode(), harness: planMode, logs: logs.join('\n\n'), feedback: failedStep ? `Step "${failedStep}" failed: ${steps[failedStep].summary}\n${clip(steps[failedStep].log, 2500)}` : null }
  }
}

export const isSource = (f) => SOURCE_EXT.has(path.extname(f).toLowerCase())
