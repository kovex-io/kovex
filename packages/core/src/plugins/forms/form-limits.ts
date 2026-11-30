import { Bytes } from '../../support/text/units.ts'

/** The form field a Session CSRF check reads the token from. */
export const FORM_CSRF_FIELD = '_csrf'

const DEFAULT_MAX_FIELDS = 1000

/** The limits `formCodec` applies when none are given. */
export const FormDefaults = {
  maxFields: DEFAULT_MAX_FIELDS
} as const

export interface FormCodecOptions {
  /** Most fields in one body. Default 1000. */
  maxFields?: number
}

const UPLOAD_BODY_MIB = 25
const DEFAULT_MAX_FILES = 10
const DEFAULT_MAX_PART_HEADER_KIB = 8
const DEFAULT_MAX_CONCURRENT_UPLOADS = 16

/** The limits `multipartCodec` applies when none are given. */
export const MultipartDefaults = {
  maxFiles: DEFAULT_MAX_FILES,
  maxFields: FormDefaults.maxFields,
  maxPartHeaderBytes: DEFAULT_MAX_PART_HEADER_KIB * Bytes.KiB
} as const

export interface MultipartOptions {
  /** Most file parts in one body. Default 10. */
  maxFiles?: number
  /** Most text parts in one body. Default 1000. */
  maxFields?: number
  /** Largest header block of one part, in bytes. Default 8 KiB. */
  maxPartHeaderBytes?: number
}

/** Most `;` separated segments in one part header; a disposition needs a value, `name` and `filename`. */
export const MAX_HEADER_PARAMETERS = 8

/** `bodyLimit` is the value a route passes as `route({ bodyLimit })` to accept uploads: 25 MiB, against the 1 MiB default. */
export const UploadDefaults = {
  bodyLimit: UPLOAD_BODY_MIB * Bytes.MiB,
  maxConcurrent: DEFAULT_MAX_CONCURRENT_UPLOADS
} as const
