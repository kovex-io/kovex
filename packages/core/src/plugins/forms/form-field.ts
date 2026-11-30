import { Encoding } from '../../support/text/encoding.ts'
import { MediaType } from '../../support/http/media-type.ts'
import { mediaTypeOf } from '../../support/http/media-range.ts'
import { decodeUrlencoded, urlencodedPairs } from '../../support/http/urlencoded.ts'
import { FormDefaults } from './form-limits.ts'
import { multipartField } from './multipart.ts'

type FieldReader = (body: Buffer, name: string, contentType: string) => string | undefined

function urlencodedField(body: Buffer, name: string): string | undefined {
  let seen = 0
  for (const pair of urlencodedPairs(body.toString(Encoding.Utf8))) {
    seen += 1
    if (seen > FormDefaults.maxFields) return undefined
    if (decodeUrlencoded(pair.name) === name) return decodeUrlencoded(pair.value)
  }
  return undefined
}

const FIELD_READERS: ReadonlyMap<string, FieldReader> = new Map([
  [MediaType.Form, urlencodedField],
  [MediaType.Multipart, multipartField]
])

/**
 * The first value of one field of a form body (urlencoded or multipart), read without building the whole object. It is
 * `undefined` for any other content type, an absent field, a file part, and a body that breaks its format.
 */
export function formField(body: Buffer, contentType: string, name: string): string | undefined {
  return FIELD_READERS.get(mediaTypeOf(contentType))?.(body, name, contentType)
}
