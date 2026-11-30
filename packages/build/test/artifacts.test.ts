import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { Type } from 'typebox'
import type { ManifestRoute } from '../src/manifest.ts'
import { generateArtifacts } from '../src/artifacts.ts'
import { schemaFingerprint, artifactKey } from '@kovex/core/internal'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { record } from '../../../test-support/values.ts'
import type { Prepared } from './helpers/run-prepare.ts'

const TEMP_PREFIX = 'kovex-artifacts-test-'

describe('generateArtifacts', () => {
  function makeManifest(routes: ManifestRoute[]) {
    return { version: 1 as const, routes }
  }

  function makeRoute(key: string, schemas: ManifestRoute['schemas']): ManifestRoute {
    return { key, method: 'GET', pattern: key.replace(/^[A-Z]+ /, ''), schemas }
  }

  test('emits fingerprints for every schema part and prepare only for supported ones', async () => {
    const fullySupported = makeRoute('GET /users/:id', [
      { part: 'params', schema: Type.Object({ id: Type.Integer() }) },
      { part: 'query', schema: Type.Object({ limit: Type.Optional(Type.Integer()) }) },
    ])
    const unsupportedBody = makeRoute('POST /users', [
      { part: 'body', schema: Type.Union([Type.String(), Type.Integer()]) },
    ])
    const manifest = makeManifest([fullySupported, unsupportedBody])

    const { code, report } = generateArtifacts(manifest)

    const fastEntries = report.filter((r) => r.status === 'fast')
    const genericEntries = report.filter((r) => r.status === 'generic')

    assert.equal(fastEntries.length, 2) // params and query of GET /users/:id
    assert.equal(genericEntries.length, 1) // body of POST /users

    const genericEntry = genericEntries[0]
    assert.ok(genericEntry)
    assert.equal(genericEntry.key, artifactKey('POST /users', 'body'))
    assert.ok(genericEntry.reason)

    const tempDir = await mkdtemp(join(tmpdir(), TEMP_PREFIX))
    const modulePath = join(tempDir, 'artifacts.mjs')
    await writeFile(modulePath, code)

    try {
      const mod = await import(modulePath)
      for (const entry of report) {
        const route = manifest.routes.find((r) =>
          r.schemas.some((s) => artifactKey(r.key, s.part) === entry.key)
        )
        if (route) {
          const schema = route.schemas.find((s) => artifactKey(route.key, s.part) === entry.key)
          if (schema) {
            assert.equal(mod.fingerprints[entry.key], schemaFingerprint(schema.schema))
          }
        }
      }
      for (const entry of fastEntries) {
        assert.ok(mod.prepare[entry.key], `prepare function missing for ${entry.key}`)
      }
    } finally {
      await rm(tempDir, { recursive: true, force: true })
    }
  })

  test('report lists generic entries with their reason', async () => {
    const route = makeRoute('POST /data', [
      { part: 'body', schema: Type.Array(Type.String()) }, // not an object at the root
    ])
    const manifest = makeManifest([route])

    const { report } = generateArtifacts(manifest)

    assert.equal(report.length, 1)
    const entry = report[0]
    assert.ok(entry)
    assert.equal(entry.status, 'generic')
    assert.equal(entry.reason, 'unsupported keyword "array"')
  })

  test('module evaluates and its fingerprints equal schemaFingerprint of the live schemas', async () => {
    const route = makeRoute('GET /items/:id', [
      { part: 'params', schema: Type.Object({ id: Type.Integer() }) },
      { part: 'query', schema: Type.Object({ q: Type.String() }) },
      { part: 'body', schema: Type.Object({ name: Type.String() }) },
    ])
    const manifest = makeManifest([route])

    const { code, report } = generateArtifacts(manifest)

    const tempDir = await mkdtemp(join(tmpdir(), TEMP_PREFIX))
    const modulePath = join(tempDir, 'artifacts.mjs')
    await writeFile(modulePath, code)

    try {
      const mod = await import(modulePath)
      for (const entry of report) {
        const schema = route.schemas.find((s) => s.part === entry.part)
        assert.ok(schema)
        assert.equal(mod.fingerprints[entry.key], schemaFingerprint(schema.schema))
      }
    } finally {
      await rm(tempDir, { recursive: true, force: true })
    }
  })

  test('a manifest without schemas yields empty tables', async () => {
    const route = makeRoute('GET /health', [])
    const manifest = makeManifest([route])

    const { code, report } = generateArtifacts(manifest)

    assert.equal(report.length, 0)
    assert.ok(code.includes('export const fingerprints = {'))
    assert.ok(code.includes('export const prepare = {'))
    assert.ok(code.includes('export default { fingerprints, prepare }'))
  })

  test('the fast paths convert text to numbers for params and query, and not for body', async () => {
    const route = makeRoute('POST /items', [
      { part: 'params', schema: Type.Object({ id: Type.Integer() }) },
      { part: 'query', schema: Type.Object({ limit: Type.Optional(Type.Integer()) }) },
      { part: 'body', schema: Type.Object({ count: Type.Integer() }) },
    ])
    const { code } = generateArtifacts(makeManifest([route]))

    const tempDir = await mkdtemp(join(tmpdir(), TEMP_PREFIX))
    const modulePath = join(tempDir, 'artifacts.mjs')
    await writeFile(modulePath, code)
    try {
      const mod: unknown = await import(modulePath)
      const prepare = record(record(mod).prepare)
      const run = (part: string, input: unknown): Prepared => {
        const fastPath = prepare[artifactKey('POST /items', part)]
        if (typeof fastPath !== 'function') assert.fail(`no fast path for ${part}`)
        const output: unknown = fastPath(input)
        return output === undefined ? undefined : record(output)
      }
      assert.deepEqual(run('params', { id: '7' }), { id: 7 })
      assert.deepEqual(run('query', { limit: '42' }), { limit: 42 })
      assert.equal(run('body', { count: '42' }), undefined)
      assert.deepEqual(run('body', { count: 42 }), { count: 42 })
    } finally {
      await rm(tempDir, { recursive: true, force: true })
    }
  })
})