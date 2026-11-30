import { Type as t } from 'typebox'
import { Empty, route, type ReplyStatusOf, type ResponseOf, type ReturnOf } from '../src/routing/spec.ts'

// Type-level test: `pnpm typecheck` is the assertion. A spec yields the types of its replies.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
const same = <A, B>(_proof: Same<A, B>): void => undefined

const many = route({ response: { 200: t.Object({ id: t.String() }), 204: Empty, 404: t.Object({ code: t.String() }) } })
const created = route({ response: { 201: t.Object({ id: t.String() }), 404: t.Object({ code: t.String() }) } })
const empty = route({ response: { 204: Empty } })
const onlyErrors = route({ response: { 404: t.Object({ code: t.String() }) } })
const none = route({ summary: 'no response' })

function aStatusYieldsItsBody(): void {
  same<ResponseOf<typeof many, 200>, { id: string }>(true)
  same<ResponseOf<typeof many, 204>, undefined>(true)
  same<ResponseOf<typeof many, 404>, { code: string }>(true)
  same<ResponseOf<typeof many, 500>, never>(true)
}

function theStatusesAreTheKeysOfTheMap(): void {
  same<ReplyStatusOf<typeof many>, 200 | 204 | 404>(true)
  same<ReplyStatusOf<typeof none>, number>(true)
}

function aPlainReturnIsTheSingleSuccessBody(): void {
  same<ReturnOf<typeof created>, { id: string }>(true)
  same<ReturnOf<typeof empty>, void | undefined | null>(true)
  same<ReturnOf<typeof many>, never>(true)
  same<ReturnOf<typeof none>, unknown>(true)
  same<ReturnOf<typeof onlyErrors>, unknown>(true)
}

function aWrongClaimDoesNotCompile(): void {
  // @ts-expect-error: the body of 200 is { id: string }, not { id: number }
  same<ResponseOf<typeof many, 200>, { id: number }>(true)
}

export { aStatusYieldsItsBody, theStatusesAreTheKeysOfTheMap, aPlainReturnIsTheSingleSuccessBody, aWrongClaimDoesNotCompile }
