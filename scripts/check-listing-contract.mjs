#!/usr/bin/env node
/**
 * Asserts this repository still satisfies the dsh.pub listing contract.
 *
 * The predicates below mirror `scripts/lib/topic-catalog-sync.mjs` in
 * dsh-pub/dsh-pub, which is what actually decides whether the daily topic crawl
 * lists or rejects this repository. Roughly half of all `dsh-plugin` topic
 * repositories are rejected, and every rejection code is a file or field that
 * can be checked here instead of discovered a day later.
 *
 * Prints exactly one terminal verdict line. Callers gate on the token, never on
 * the exit code alone.
 *
 *   LISTING_CONTRACT_VERDICT=PASS           exit 0
 *   LISTING_CONTRACT_VERDICT=FAIL           exit 1
 *   LISTING_CONTRACT_VERDICT=INDETERMINATE  exit 3
 *
 * Usage: node scripts/check-listing-contract.mjs [--self-test|--links]
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/
const VERSION = /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,127}$/
const LICENSE = /^[A-Za-z0-9][A-Za-z0-9 .()+-]{0,63}$/
const PATH_SEGMENT = /^[A-Za-z0-9._@-]+$/
const MAX_FILE_BYTES = 1_000_000
const MAX_DESCRIPTION_LENGTH = 500
const MIN_DESCRIPTION_LENGTH = 12

/**
 * Evaluate the contract over one repository root.
 * @param {string} root Repository root to inspect.
 * @param {(p: string) => boolean} exists Existence probe, injected for the self-test.
 * @param {(p: string) => string} read Text reader, injected for the self-test.
 * @param {(p: string) => number} size Byte-size probe, injected for the self-test.
 * @returns {{failures: string[], notes: string[]}}
 */
export function evaluate(root, exists, read, size) {
  const failures = []
  const notes = []
  const fail = (code, detail) => failures.push(`${code}: ${detail}`)
  const at = (p) => resolve(root, p)

  let manifest
  try {
    manifest = JSON.parse(read(at('package.json')))
  } catch (error) {
    fail('missing_manifest', `root package.json unreadable (${error.message})`)
    return { failures, notes }
  }
  if (typeof manifest !== 'object' || manifest === null || Array.isArray(manifest)) {
    fail('invalid_manifest', 'root package.json is not a JSON object')
    return { failures, notes }
  }

  const patch = manifest.dsh?.bundle?.patch
  if (typeof patch !== 'string' || !patch.trim()) {
    fail('missing_bundle_manifest', 'package.json does not declare dsh.bundle.patch')
  }
  const name = typeof manifest.name === 'string' ? manifest.name.trim() : ''
  const version = typeof manifest.version === 'string' ? manifest.version.trim() : ''
  const license = typeof manifest.license === 'string' ? manifest.license.trim() : ''
  if (name.length > 214 || !PACKAGE_NAME.test(name)) fail('invalid_manifest', `name ${JSON.stringify(name)}`)
  if (!VERSION.test(version)) fail('invalid_manifest', `version ${JSON.stringify(version)}`)
  if (!LICENSE.test(license)) fail('invalid_manifest', 'package.json needs a license STRING as well as a LICENSE file')
  if (manifest.dsh?.client !== undefined) {
    fail('invalid_client', 'dsh.client is declared; this bundle deliberately omits it')
  }

  const runtime =
    (typeof manifest.main === 'string' ? manifest.main : undefined) ??
    (typeof manifest.exports === 'object' ? manifest.exports?.['.'] : manifest.exports)
  if (typeof runtime !== 'string' || !runtime) fail('missing_runtime', 'no main / exports["."] entry')

  const normalize = (value, label) => {
    const input = String(value).trim().replace(/^\.\//, '').replace(/\/+$/g, '')
    const segments = input.split('/')
    const safe =
      input &&
      !input.startsWith('/') &&
      input.length <= 512 &&
      !/[\\?#]/.test(input) &&
      segments.every((s) => s && s.length <= 100 && s !== '.' && s !== '..' && PATH_SEGMENT.test(s))
    if (!safe) fail('invalid_path', `${label} ${JSON.stringify(value)}`)
    return segments.join('/')
  }

  const blob = (path, code) => {
    if (!exists(at(path))) {
      fail(code, `${path} is not committed`)
      return null
    }
    if (size(at(path)) > MAX_FILE_BYTES) fail(code, `${path} exceeds ${MAX_FILE_BYTES} bytes`)
    return read(at(path))
  }

  const patchText = typeof patch === 'string' ? blob(normalize(patch, 'dsh.bundle.patch'), 'invalid_patch') : null
  if (typeof runtime === 'string') blob(normalize(runtime, 'runtime entry'), 'missing_runtime')
  const readme = blob('README.md', 'missing_readme')
  if (!exists(at('LICENSE')) && !exists(at('LICENSE.md'))) {
    fail('missing_license', 'no committed root LICENSE or LICENSE.md')
  }

  // The crawler parses the patch as YAML and requires an array of mappings.
  // Without a YAML parser this leg is unproven, never silently passed.
  if (patchText !== null) {
    const rows = patchText
      .split(/\r?\n/)
      .filter((line) => /^\s*-\s/.test(line) && !/^\s+/.test(line))
    if (!rows.length) fail('invalid_patch', 'patch declares no top-level rows')
    if (!/^\s*-\s*insert:/m.test(patchText)) {
      fail('invalid_patch', 'no `- insert:` row; a bare `- id:` only overrides an existing row')
    }
    notes.push('patch YAML validated structurally, not by a YAML parser')
  }

  const description = typeof manifest.description === 'string' ? manifest.description.trim() : ''
  if (description.length < MIN_DESCRIPTION_LENGTH || description.length > MAX_DESCRIPTION_LENGTH) {
    fail('listing_description', `description is ${description.length} chars; the listing card needs 12..500`)
  }

  // Not rejection codes, but empty listing-page fields if absent.
  const heading = (pattern) => new RegExp(`^#{2,6}\\s+.*(${pattern})`, 'im').test(readme ?? '')
  if (!heading('model experience')) fail('listing_section', 'README has no "Model Experience" heading')
  if (!heading('known limitations|limitations')) fail('listing_section', 'README has no "Known Limitations" heading')

  return { failures, notes }
}

function selfTest() {
  const results = []
  const check = (label, condition) => results.push([label, Boolean(condition)])
  const files = (overrides) => {
    const base = {
      'package.json': JSON.stringify({
        name: 'dsh-algovault',
        version: '0.1.0',
        license: 'MIT',
        description: 'A description comfortably longer than twelve characters.',
        main: 'index.js',
        dsh: { bundle: { patch: './cordis.patch.yml' } },
      }),
      'cordis.patch.yml': '- insert:\n    - id: x\n      name: y\n',
      'index.js': 'export const name = "x"\n',
      'README.md': '## Model Experience\nx\n## Known Limitations\ny\n',
      LICENSE: 'MIT',
    }
    // An explicit `undefined` means "this file is absent", so the key must be
    // deleted — spreading it would leave `'LICENSE' in base` true and make the
    // absence assertions vacuous.
    for (const [k, v] of Object.entries(overrides)) {
      if (v === undefined) delete base[k]
      else base[k] = v
    }
    const key = (p) => p.replace(/^\/fixture\/?/, '')
    return {
      exists: (p) => key(p) in base,
      read: (p) => {
        if (!(key(p) in base)) throw new Error('ENOENT')
        return base[key(p)]
      },
      size: (p) => Buffer.byteLength(base[key(p)] ?? ''),
    }
  }
  const run = (overrides) => {
    const f = files(overrides)
    return evaluate('/fixture', f.exists, f.read, f.size).failures
  }

  // The fixture corpus is built here, so an empty result is a defect in the test.
  check('clean fixture passes', run({}).length === 0)
  check('missing LICENSE fails', run({ LICENSE: undefined }).some((m) => m.startsWith('missing_license')))
  check('no license string fails', run({ 'package.json': JSON.stringify({ name: 'x', version: '1', main: 'index.js', description: 'twelve chars plus', dsh: { bundle: { patch: './cordis.patch.yml' } } }) }).some((m) => m.includes('license STRING')))
  check('bare id row fails', run({ 'cordis.patch.yml': '- id: x\n  name: y\n' }).some((m) => m.includes('insert')))
  check('short description fails', run({ 'package.json': JSON.stringify({ name: 'x', version: '1', license: 'MIT', description: 'short', main: 'index.js', dsh: { bundle: { patch: './cordis.patch.yml' } } }) }).some((m) => m.startsWith('listing_description')))
  check('dsh.client fails', run({ 'package.json': JSON.stringify({ name: 'x', version: '1', license: 'MIT', description: 'twelve chars plus', main: 'index.js', dsh: { bundle: { patch: './cordis.patch.yml' }, client: './c.js' } }) }).some((m) => m.startsWith('invalid_client')))
  check('no Model Experience heading fails', run({ 'README.md': '## Known Limitations\ny\n' }).some((m) => m.startsWith('listing_section')))

  // Deleting the LICENSE row from the fixture must break the clean case too —
  // proves the fixture is actually read rather than assumed.
  check('fixture is load-bearing', run({ 'README.md': '' }).length > 0)

  for (const [label, pass] of results) console.log(`  ${pass ? 'ok  ' : 'FAIL'} ${label}`)
  const failed = results.filter(([, pass]) => !pass).length
  if (!results.length) {
    console.log('LISTING_CONTRACT_VERDICT=INDETERMINATE')
    process.exit(3)
  }
  console.log(`SELF-TEST: ${failed ? `FAIL (${failed})` : `PASS (${results.length})`}`)
  console.log(`LISTING_CONTRACT_VERDICT=${failed ? 'FAIL' : 'PASS'}`)
  process.exit(failed ? 1 : 0)
}

/**
 * Opt-in network mode: every outbound README link must resolve.
 *
 * Kept out of the default path deliberately — it needs the network, so folding
 * it in would make the contract verdict INDETERMINATE offline for a reason that
 * has nothing to do with the listing contract. A 405 counts as reachable: the
 * MCP endpoint is POST-only and answers GET with Method Not Allowed.
 */
async function checkLinks() {
  const readme = readFileSync(resolve(ROOT, 'README.md'), 'utf8')
  const urls = [...new Set((readme.match(/https:\/\/[^)\s<>`"]+/g) ?? []).map((u) => u.replace(/[.,]$/, '')))]
  if (!urls.length) {
    console.log('README carries no outbound links, which is not the expected shape')
    console.log('LINKS_VERDICT=INDETERMINATE')
    process.exit(3)
  }
  const dead = []
  for (const url of urls) {
    let status = 0
    try {
      status = (await fetch(url, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(20_000) })).status
    } catch (error) {
      console.log(`  ??? ${url} (${error.message})`)
      console.log('LINKS_VERDICT=INDETERMINATE')
      process.exit(3)
    }
    const ok = status < 400 || status === 405
    console.log(`  ${ok ? 'ok  ' : 'DEAD'} ${status} ${url}`)
    if (!ok) dead.push(`${url} -> ${status}`)
  }
  console.log(`checked ${urls.length} links`)
  console.log(`LINKS_VERDICT=${dead.length ? 'FAIL' : 'PASS'}`)
  process.exit(dead.length ? 1 : 0)
}

if (process.argv.includes('--self-test')) selfTest()
if (process.argv.includes('--links')) await checkLinks()

let outcome
try {
  outcome = evaluate(ROOT, existsSync, (p) => readFileSync(p, 'utf8'), (p) => statSync(p).size)
} catch (error) {
  console.log(`could not evaluate the contract: ${error.message}`)
  console.log('LISTING_CONTRACT_VERDICT=INDETERMINATE')
  process.exit(3)
}
for (const note of outcome.notes) console.log(`note: ${note}`)
for (const failure of outcome.failures) console.log(`reject: ${failure}`)
console.log(`checked ${ROOT}`)
console.log(`LISTING_CONTRACT_VERDICT=${outcome.failures.length ? 'FAIL' : 'PASS'}`)
process.exit(outcome.failures.length ? 1 : 0)
