import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'

const BIG_ASSET_BYTES = 100 * 1024
const SEED = 'kovex-load-big-asset'
const target = process.argv[2]

const blocks = []
let size = 0
for (let counter = 0; size < BIG_ASSET_BYTES; counter++) {
  const block = createHash('sha256').update(`${SEED}:${counter}`).digest()
  blocks.push(block)
  size += block.length
}
writeFileSync(target, Buffer.concat(blocks).subarray(0, BIG_ASSET_BYTES))
