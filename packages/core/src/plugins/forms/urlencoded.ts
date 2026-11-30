import type { BodyCodec } from '../content-negotiation/content-negotiation.ts'
import type { QueryParams } from '../../routing/spec.ts'
import { Encoding } from '../../support/text/encoding.ts'
import { MediaType } from '../../support/http/media-type.ts'
import { isPollutionKey } from '../../support/schema/safe-json.ts'
import { appendFormValue, decodeUrlencoded, urlencodedPairs } from '../../support/http/urlencoded.ts'
import { FORM_CSRF_FIELD, FormDefaults, type FormCodecOptions } from './form-limits.ts'
import { FormMessage } from './forms-messages.ts'

function decodedOrRefused(text: string): string {
  const decoded = decodeUrlencoded(text)
  if (decoded === undefined) throw new SyntaxError(FormMessage.malformedEncoding)
  return decoded
}

function parseUrlencoded(text: string, maxFields: number): QueryParams {
  const fields: QueryParams = Object.create(null)
  let count = 0
  for (const pair of urlencodedPairs(text)) {
    count += 1
    if (count > maxFields) throw new RangeError(FormMessage.tooManyFields(maxFields))
    const name = decodedOrRefused(pair.name)
    if (isPollutionKey(name)) throw new SyntaxError(FormMessage.forbiddenKey)
    if (name === FORM_CSRF_FIELD) continue
    appendFormValue(fields, name, decodedOrRefused(pair.value))
  }
  return fields
}

/** Parses `application/x-www-form-urlencoded` bodies for ContentNegotiation. Every value is text, so Validation converts it. */
export function formCodec(options: FormCodecOptions = {}): BodyCodec {
  const maxFields = options.maxFields ?? FormDefaults.maxFields
  if (!Number.isInteger(maxFields) || maxFields < 1) throw new RangeError(FormMessage.invalidMaxFields)
  return {
    contentType: MediaType.Form,
    textValues: true,
    parse: (body) => parseUrlencoded(body.toString(Encoding.Utf8), maxFields)
  }
}
