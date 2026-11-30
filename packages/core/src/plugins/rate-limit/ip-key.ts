import { isIPv6 } from 'node:net'
import { Radix } from '../../support/text/units.ts'

const GROUP_COUNT = 8
const GROUP_BITS = 16n
const ADDRESS_BITS = 128n
const NO_BITS = 0n
const ZONE_SEPARATOR = '%'
const GROUP_SEPARATOR = ':'
const COMPRESSION = '::'
const OCTET_SEPARATOR = '.'
const OCTET_BITS = 8
const PREFIX_SEPARATOR = '/'
const ZERO_GROUP = '0'
const IPV4_BITS = 32n
const IPV4_MAPPED_MARKER = 0xffffn
const OCTET_MASK = 0xffn
const OCTET_COUNT = 4

function hextetsOfIpv4Tail(groups: readonly string[]): string[] {
  const tail = groups[groups.length - 1] ?? ''
  if (!tail.includes(OCTET_SEPARATOR)) return [...groups]
  const [a = 0, b = 0, c = 0, d = 0] = tail.split(OCTET_SEPARATOR).map(Number)
  const pair = (high: number, low: number): string => ((high << OCTET_BITS) | low).toString(Radix.Hex)
  return [...groups.slice(0, -1), pair(a, b), pair(c, d)]
}

function groupsOf(part: string): string[] {
  return part === '' ? [] : hextetsOfIpv4Tail(part.split(GROUP_SEPARATOR))
}

function expandedGroups(address: string): string[] {
  const [head = '', tail] = address.split(COMPRESSION)
  const first = groupsOf(head)
  if (tail === undefined) return first
  const last = groupsOf(tail)
  return [...first, ...Array<string>(GROUP_COUNT - first.length - last.length).fill(ZERO_GROUP), ...last]
}

function addressBits(address: string): bigint {
  const withoutZone = address.split(ZONE_SEPARATOR)[0] ?? address
  return expandedGroups(withoutZone).reduce((value, group) => (value << GROUP_BITS) | BigInt(parseInt(group, Radix.Hex)), NO_BITS)
}

function dottedIpv4(bits: bigint): string {
  const octets = Array.from({ length: OCTET_COUNT }, (_, index) => (bits >> (BigInt(OCTET_BITS) * BigInt(OCTET_COUNT - 1 - index))) & OCTET_MASK)
  return octets.join(OCTET_SEPARATOR)
}

/**
 * The rate-limit key of an address: an IPv4 address or any other string is kept as written, an IPv4-mapped IPv6 address
 * (`::ffff:a.b.c.d`, what a dual-stack socket reports) is keyed as that IPv4 address, and any other IPv6 address becomes
 * its first `ipv6Prefix` bits, so a client that owns a whole prefix cannot mint a new key per address.
 */
export function ipKey(address: string, ipv6Prefix: number): string {
  if (!isIPv6(address)) return address
  const bits = addressBits(address)
  if (bits >> IPV4_BITS === IPV4_MAPPED_MARKER) return dottedIpv4(bits)
  const kept = bits >> (ADDRESS_BITS - BigInt(ipv6Prefix))
  return `${kept.toString(Radix.Hex)}${PREFIX_SEPARATOR}${ipv6Prefix}`
}
