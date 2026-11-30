import { test } from 'node:test'
import assert from 'node:assert/strict'
import { installSize } from '../../../scripts/lib/install-size.ts'

test('the install size is the sum of the published files', () => {
  assert.deepEqual(installSize([{ path: 'a.js', bytes: 10 }, { path: 'b.d.ts', bytes: 5 }]), { files: 2, bytes: 15 })
})

test('no published files install nothing', () => {
  assert.deepEqual(installSize([]), { files: 0, bytes: 0 })
})
