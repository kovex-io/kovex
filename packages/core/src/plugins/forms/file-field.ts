import { Type, type TUnsafe } from 'typebox'
import { FILE_SCHEMA_MARKER } from '../../support/schema/file-schema.ts'
import { FileFieldMessage } from './forms-messages.ts'
import type { UploadedFile } from './uploaded-file.ts'

export interface FileFieldOptions {
  /** Largest file, in bytes. A larger one fails validation on its `size`. Without it, only the route's body limit bounds a file. */
  maxBytes?: number
  /** The content types accepted, matched exactly against what the client declared. Without it, any. */
  types?: readonly string[]
}

function contentTypeSchema(types: readonly string[] | undefined): ReturnType<typeof Type.String> | ReturnType<typeof Type.Union> {
  if (types === undefined) return Type.String()
  if (types.length === 0) throw new RangeError(FileFieldMessage.emptyTypes)
  return Type.Union(types.map((type) => Type.Literal(type)))
}

function sizeSchema(maxBytes: number | undefined): ReturnType<typeof Type.Integer> {
  if (maxBytes === undefined) return Type.Integer({ minimum: 0 })
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new RangeError(FileFieldMessage.invalidMaxBytes)
  return Type.Integer({ minimum: 0, maximum: maxBytes })
}

// `data` is Unsafe so the validator never walks a file's bytes; this is the check that stands in for its type, so a JSON body cannot pass as an upload.
function isHeldInMemory(file: Pick<UploadedFile, 'data' | 'size'>): boolean {
  return Buffer.isBuffer(file.data) && file.data.length === file.size
}

/**
 * A body field that is an uploaded file: a handler's `ctx.body.avatar` is an `UploadedFile`. The content type is what
 * the client declared, so it is not proof of what the bytes are.
 */
export function fileField(options: FileFieldOptions = {}): TUnsafe<UploadedFile> {
  const shape = Type.Object({
    filename: Type.String(),
    contentType: contentTypeSchema(options.types),
    size: sizeSchema(options.maxBytes),
    data: Type.Unsafe<Buffer>({})
  }, { [FILE_SCHEMA_MARKER]: true })
  const file = Type.Refine(shape, isHeldInMemory, () => FileFieldMessage.notUploaded)
  return Type.Unsafe<UploadedFile>(file)
}
