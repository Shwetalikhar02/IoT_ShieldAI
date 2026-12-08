/**
 * Module 4a - plain-English explanation per patch. Uses the LLM when available,
 * otherwise a CWE knowledge base filled with the concrete finding/patch facts.
 */
import { chat, isAvailable, extractJson } from '../llm/client.js'
import { cweFamily, cweTitle } from '../scanner/cwe.js'

const KB = {
  bof: {
    what: 'a buffer overflow: data is copied into a fixed-size buffer without checking that it fits',
    exploit: 'An attacker sends an over-long value (for an IoT device typically an MQTT topic, HTTP header, BLE characteristic or serial command). The extra bytes overwrite neighbouring memory - on the stack this includes saved registers and the return address, so the attacker can crash the device (denial of service) or redirect execution to injected code and take over the firmware.',
    why: 'The fixed code bounds every write by the real capacity of the destination (sizeof the buffer) and guarantees NUL termination, so oversized input is truncated instead of spilling into adjacent memory.',
  },
  fmt: {
    what: 'an uncontrolled format string: attacker-supplied text is used as the printf format',
    exploit: 'An attacker publishes a payload containing format directives such as %x %s or %n. %x/%s walk the stack and leak memory (keys, pointers that defeat ASLR); %n writes to memory and can be chained into arbitrary code execution.',
    why: 'The data is now passed as an argument to a constant "%s" format, so any % characters in it are printed literally and never interpreted.',
  },
  int: {
    what: 'an integer overflow: an arithmetic result wraps around before it is used as a size or index',
    exploit: 'An attacker chooses a count/length so that the multiplication wraps (e.g. 4097 x 16 in a 16-bit size type becomes 16). A tiny buffer is allocated, and the following loop writes the full amount into it, corrupting the heap.',
    why: 'The fixed code uses an API with defined overflow behaviour (calloc() checks the multiplication and returns NULL; strtol() reports out-of-range input) so a wrapped size can no longer reach the allocator or the copy loop.',
  },
  uaf: {
    what: 'a use-after-free (or double free): heap memory is accessed after it has been released',
    exploit: 'After free() the allocator may hand the same memory to another request. If an attacker can trigger an allocation in between (e.g. by sending a crafted packet), the dangling pointer reads or writes attacker-controlled data, leading to information leaks, heap corruption or code execution.',
    why: 'The memory is only released after its last use and the pointer is set to NULL immediately, so there is no dangling reference and a repeated free() becomes a harmless no-op.',
  },
  cred: {
    what: 'a hard-coded credential: a password/key is embedded in the firmware source and therefore in every shipped binary',
    exploit: 'Anyone who obtains one firmware image (download from the vendor site, dump the flash over JTAG/UART) can run `strings` on it and recover the secret, then log into every device of the fleet or impersonate it towards the cloud broker.',
    why: 'The literal secret is removed from the source. The value is now provisioned per device/build (compile-time -D option or secure storage), so the repository and the generic image no longer contain it.',
  },
  null: {
    what: 'a NULL pointer dereference: a pointer that can be NULL (e.g. failed allocation) is used without a check',
    exploit: 'An attacker exhausts memory or triggers the failing path; the firmware dereferences NULL and crashes or reboots, giving a reliable denial of service (and on MCUs without an MPU, a write to address 0 can corrupt the vector table).',
    why: 'The pointer is checked right after it is obtained and the function returns an error instead of dereferencing it.',
  },
}
const generic = {
  what: 'a memory-safety / robustness weakness reported by static analysis',
  exploit: 'Malformed input reaching this code path can trigger undefined behaviour, which on embedded targets typically means crashes, corrupted state or exploitable memory corruption.',
  why: 'The fix removes the undefined behaviour while keeping the function signature and the observable behaviour on valid inputs.',
}

function template({ finding, patch, verification }) {
  const kb = KB[cweFamily(finding.cwe)] || generic
  const where = `${finding.function ? `${finding.function}() in ` : ''}${finding.file}:${finding.line}`
  const lastDesc = patch.history?.filter((h) => h.passed).at(-1)?.description || patch.ruleDescription || ''
  const san = verification?.sanitizer
  const reproduced = san?.metrics?.reproduced
  return {
    title: `${finding.cwe || ''} ${cweTitle(finding.cwe)}`.trim(),
    summary: `The code at ${where} (\`${finding.snippet}\`) contains ${kb.what}. ${finding.description || ''}`.trim(),
    exploitScenario: kb.exploit,
    whyItWorks: `${lastDesc ? `${lastDesc} ` : ''}${kb.why}`,
    riskReduced: `Removes a ${finding.severity}-severity ${finding.cwe || 'weakness'}. ${reproduced ? `The exploit input that crashed the original build under AddressSanitizer runs clean on the patched build. ` : ''}${verification?.functional?.status === 'pass' ? `${verification.functional.summary} ` : ''}${verification?.performance?.summary ? `Performance: ${verification.performance.summary}` : ''}`.trim(),
    source: 'template',
  }
}

export async function explainPatch({ finding, patch, verification }) {
  const base = template({ finding, patch, verification })
  if (!(await isAvailable())) return base
  try {
    const text = await chat([
      { role: 'system', content: 'You explain firmware security fixes to IoT product managers. Answer with a JSON object only.' },
      {
        role: 'user',
        content: `Vulnerability ${finding.cwe} (${cweTitle(finding.cwe)}) at ${finding.file}:${finding.line}: ${finding.description}
Code: ${finding.snippet}
Patch (unified diff):
${(patch.diff || '').slice(0, 3000)}
Verification: ${['compile', 'sanitizer', 'staticRescan', 'functional', 'performance'].map((s) => `${s}=${verification?.[s]?.status}`).join(', ')}

Return JSON {"summary": "what the bug is (2 sentences)", "exploitScenario": "how an attacker exploits it on an IoT device", "whyItWorks": "why the fix removes it", "riskReduced": "the risk reduced, 1-2 sentences"}`,
      },
    ], { maxTokens: 700 })
    const j = extractJson(text)
    if (!j?.summary) return base
    return { ...base, summary: j.summary, exploitScenario: j.exploitScenario || base.exploitScenario, whyItWorks: j.whyItWorks || base.whyItWorks, riskReduced: j.riskReduced || base.riskReduced, source: 'llm' }
  } catch {
    return base
  }
}
