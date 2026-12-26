/** see packages/dsh/scripts/check-composition-report.ts */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { GATED_SPECS, checkCompositionReport } from './check-composition-report.ts'
import { LOCAL_SKILL_MOUNT_SKIP_REASON } from '../tests/skip-reasons.ts'

const [
  { file: SESSION_SPEC, expectedExecuted: SESSION_CASES },
  { file: SKILLS_SPEC, expectedExecuted: SKILLS_CASES },
] = GATED_SPECS
const SCRIPT = join(import.meta.dir, 'check-composition-report.ts')

const scratch = mkdtempSync(join(tmpdir(), 'dsh-composition-report-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

function testcase(file: string, name: string, skipped = false): string {
  if (!skipped) return `<testcase name="${name}" classname="suite" file="${file}" line="1" />`
  return `<testcase name="${name}" classname="suite" file="${file}" line="1"><skipped /></testcase>`
}

const ordinary = (file: string, count: number): string[] =>
  Array.from({ length: count }, (_, index) => testcase(file, `case ${index + 1}`))

const gated = (file: string, count: number, skipped = false): string[] =>
  Array.from({ length: count }, (_, index) =>
    testcase(file, `mounts the real composition surface ${index + 1} (${LOCAL_SKILL_MOUNT_SKIP_REASON})`, skipped))

function suite(file: string, cases: string[], nested = true): string {
  const body = cases.join('\n')
  const inner = nested && cases.length > 0 ? `<testsuite name="suite" file="${file}" line="1">\n${body}\n</testsuite>` : body
  return `<testsuite name="${file}" file="${file}" tests="${cases.length}">\n${inner}\n</testsuite>`
}

const report = (...suites: string[]): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="bun test">\n${suites.join('\n')}\n</testsuites>`

function runScript(xml: string): { exitCode: number; stdout: string; stderr: string } {
  const path = join(scratch, `report-${Math.random().toString(36).slice(2)}.xml`)
  writeFileSync(path, xml)
  const proc = Bun.spawnSync(['bun', SCRIPT, path], { cwd: join(import.meta.dir, '..') })
  return { exitCode: proc.exitCode ?? -1, stdout: proc.stdout.toString(), stderr: proc.stderr.toString() }
}

const VALID_XML = report(suite(SESSION_SPEC, gated(SESSION_SPEC, SESSION_CASES)), suite(SKILLS_SPEC, gated(SKILLS_SPEC, SKILLS_CASES)))
const SKIPPED_XML = report(suite(SESSION_SPEC, gated(SESSION_SPEC, SESSION_CASES)), suite(SKILLS_SPEC, [...gated(SKILLS_SPEC, SKILLS_CASES - 1), ...gated(SKILLS_SPEC, 1, true)]))
const DELETED_XML = report(suite(SESSION_SPEC, gated(SESSION_SPEC, SESSION_CASES - 1)), suite(SKILLS_SPEC, gated(SKILLS_SPEC, SKILLS_CASES)))

describe('composition report gate — synthetic reports', () => {
  test('valid: both gated files executed, an unrelated file and ordinary skipped case may skip', () => {
    const check = checkCompositionReport(report(
      suite(SESSION_SPEC, [...gated(SESSION_SPEC, SESSION_CASES), testcase(SESSION_SPEC, 'an ordinary case', true)]),
      suite(SKILLS_SPEC, gated(SKILLS_SPEC, SKILLS_CASES)),
      suite('tests/install-e2e.spec.ts', [testcase('tests/install-e2e.spec.ts', 'no dsh bin on PATH', true)], false),
    ))
    expect(check.ok).toBe(true)
    if (!check.ok) return
    expect(check.files.map((entry) => entry.file)).toEqual([SESSION_SPEC, SKILLS_SPEC])
    expect(check.files.every((entry) => entry.skipped === 0)).toBe(true)
  })

  test('over-executed: a parametrized gated case may exceed the pinned count', () => {
    const check = checkCompositionReport(report(
      suite(SESSION_SPEC, gated(SESSION_SPEC, SESSION_CASES + 1)),
      suite(SKILLS_SPEC, gated(SKILLS_SPEC, SKILLS_CASES + 1)),
    ))
    expect(check.ok).toBe(true)
  })

  test.each([
    {
      name: 'deleted gated case names file and both counts',
      xml: DELETED_XML,
      expected: [SESSION_SPEC, `executed ${SESSION_CASES - 1}`, `expected at least ${SESSION_CASES}`],
    },
    {
      name: 'ordinary cases cannot stand in for a missing gated case',
      xml: report(suite(SESSION_SPEC, [...ordinary(SESSION_SPEC, 9), ...gated(SESSION_SPEC, SESSION_CASES - 1)]), suite(SKILLS_SPEC, gated(SKILLS_SPEC, SKILLS_CASES))),
      expected: [SESSION_SPEC, `executed ${SESSION_CASES - 1} gated case(s)`, `expected at least ${SESSION_CASES}`],
    },
    {
      name: 'deleting every gated case from a many-case file refuses',
      xml: report(suite(SESSION_SPEC, ordinary(SESSION_SPEC, 11)), suite(SKILLS_SPEC, gated(SKILLS_SPEC, SKILLS_CASES))),
      expected: [SESSION_SPEC, 'no executed gated case'],
    },
    {
      name: 'skipped gated case names that file',
      xml: SKIPPED_XML,
      expected: [SKILLS_SPEC, 'skipped'],
    },
    {
      name: 'missing gated suite names that file',
      xml: report(suite(SESSION_SPEC, gated(SESSION_SPEC, SESSION_CASES)), suite('tests/invariant.spec.ts', [testcase('tests/invariant.spec.ts', 'exports')], false)),
      expected: [SKILLS_SPEC, 'absent'],
    },
    {
      name: 'empty gated suite names that file',
      xml: report(suite(SESSION_SPEC, gated(SESSION_SPEC, SESSION_CASES)), suite(SKILLS_SPEC, [])),
      expected: [SKILLS_SPEC, 'no executed gated case'],
    },
  ])('$name', ({ xml, expected }) => {
    const check = checkCompositionReport(xml)
    expect(check.ok).toBe(false)
    if (check.ok) return
    for (const needle of expected) expect(check.reason).toContain(needle)
  })
})

describe('composition report gate — script exit status', () => {
  test.each([
    { name: 'exits 0 and reports population when gate holds', xml: VALID_XML, exitCode: 0, stdout: [`${SKILLS_SPEC} executed=${SKILLS_CASES} skipped=0`], stderr: [] },
    { name: 'exits 1 naming offending file when a gated case skipped', xml: SKIPPED_XML, exitCode: 1, stdout: [], stderr: [SKILLS_SPEC] },
    { name: 'exits 1 with expected-vs-actual counts when a gated case was deleted', xml: DELETED_XML, exitCode: 1, stdout: [], stderr: [SESSION_SPEC, `executed ${SESSION_CASES - 1}`, `expected at least ${SESSION_CASES}`] },
  ])('$name', ({ xml, exitCode, stdout, stderr }) => {
    const run = runScript(xml)
    expect(run.exitCode).toBe(exitCode)
    if (stderr.length === 0) expect(run.stderr).toBe('')
    for (const needle of stdout) expect(run.stdout).toContain(needle)
    for (const needle of stderr) expect(run.stderr).toContain(needle)
  })
})

describe("composition report gate — the reporter's own output", () => {
  const realRoot = mkdtempSync(join(tmpdir(), 'dsh-composition-real-'))
  afterAll(() => rmSync(realRoot, { recursive: true, force: true }))

  const marker = `(${LOCAL_SKILL_MOUNT_SKIP_REASON})`
  const gatedCase = (index: number, skipped = false): string =>
    `test${skipped ? '.skip' : ''}("mounts the real composition surface ${index} ${marker}", () => {})`

  function realReport(sessionCases: readonly string[]): string {
    mkdirSync(join(realRoot, 'tests'), { recursive: true })
    writeFileSync(join(realRoot, SESSION_SPEC), `import { test } from 'bun:test'\n${sessionCases.join('\n')}\ntest("an ordinary case", () => {})\n`)
    writeFileSync(join(realRoot, SKILLS_SPEC), `import { test } from 'bun:test'\n${Array.from({ length: SKILLS_CASES }, (_, index) => gatedCase(index + 1)).join('\n')}\n`)
    const reportPath = join(realRoot, 'report.xml')
    const proc = Bun.spawnSync(
      [process.execPath, 'test', SESSION_SPEC, SKILLS_SPEC, '--reporter=junit', `--reporter-outfile=${reportPath}`],
      { cwd: realRoot },
    )
    expect(proc.exitCode).toBe(0)
    return readFileSync(reportPath, 'utf8')
  }

  test('a real report of executed gated cases satisfies the gate', () => {
    const check = checkCompositionReport(realReport(Array.from({ length: SESSION_CASES }, (_, index) => gatedCase(index + 1))))
    expect(check).toEqual({
      ok: true,
      files: [
        { file: SESSION_SPEC, executed: SESSION_CASES, skipped: 0 },
        { file: SKILLS_SPEC, executed: SKILLS_CASES, skipped: 0 },
      ],
    })
  })

  test('a real report of one executed and one skipped gated case is refused by name', () => {
    const check = checkCompositionReport(realReport([gatedCase(1), gatedCase(2, true)]))
    expect(check.ok).toBe(false)
    if (check.ok) return
    expect(check.reason).toContain(SESSION_SPEC)
    expect(check.reason).toContain('1 skipped gated case(s)')
  })
})

describe('composition report gate — build-time purity', () => {
  test('importing the gate leaves Function.prototype.toString untouched', () => {
    const probe = join(scratch, 'import-gate.ts')
    writeFileSync(probe, [
      `const gate = ${JSON.stringify(pathToFileURL(SCRIPT).href)}`,
      'const intrinsic = Function.prototype.toString',
      'await import(gate)',
      'if (Function.prototype.toString !== intrinsic) {',
      '  console.error("importing the gate replaced Function.prototype.toString")',
      '  process.exit(1)',
      '}',
    ].join('\n'))
    const proc = Bun.spawnSync(['bun', probe], { cwd: join(import.meta.dir, '..') })
    expect(proc.stderr.toString()).toBe('')
    expect(proc.exitCode).toBe(0)
  })
})
