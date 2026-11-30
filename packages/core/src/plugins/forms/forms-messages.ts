export const FormMessage = {
  malformedEncoding: 'A form field is not valid percent-encoding',
  tooManyFields: (limit: number): string => `A form body holds at most ${limit} fields`,
  forbiddenKey: 'A form field name is not allowed',
  invalidMaxFields: 'formCodec: maxFields must be a positive integer'
} as const

export const MultipartMessage = {
  invalidLimit: (name: string): string => `multipartCodec: ${name} must be a positive integer`,
  missingBoundary: 'The multipart Content-Type has no usable boundary parameter',
  invalidBoundaryLength: (shortest: number, longest: number): string => `A multipart boundary is ${shortest} to ${longest} characters`,
  noOpeningDelimiter: 'The multipart body does not start with its boundary',
  noClosingDelimiter: 'The multipart body has no closing delimiter',
  junkAfterDelimiter: 'A multipart delimiter is followed by neither a line break nor the closing dashes',
  partHeadersUnfinished: (limit: number): string => `A multipart part header is unterminated or over ${limit} bytes`,
  tooManyFiles: (limit: number): string => `A multipart body holds at most ${limit} files`,
  tooManyFields: (limit: number): string => `A multipart body holds at most ${limit} fields`,
  malformedHeaderLine: 'A multipart part header line is not "name: value"',
  repeatedHeader: 'A multipart part repeats a header',
  notFormData: 'A multipart part is not a form-data part',
  missingName: 'A multipart part has no name',
  repeatedParameter: 'A header parameter is given twice',
  unterminatedQuote: 'A quoted header parameter is not closed',
  textAfterQuote: 'A quoted header parameter is followed by text',
  forbiddenKey: 'A multipart part name is not allowed',
  controlCharacter: 'A part name, filename or content type holds a control character',
  dotFilename: 'A filename is a dot segment',
  emptyFilename: 'A file part has no filename',
  spoofingCharacter: 'A filename holds a control or direction-changing character',
  tooManyParameters: (limit: number): string => `A part header holds at most ${limit} parameters`
} as const

export const FileFieldMessage = {
  invalidMaxBytes: 'fileField: maxBytes must be a positive safe integer',
  notUploaded: 'A file field must be an uploaded file, with data as long as its size',
  emptyTypes: 'fileField: types must list at least one content type'
} as const

export const UploadsMessage = {
  invalidMaxConcurrent: 'Uploads: maxConcurrent must be a positive integer',
  busy: 'Too many uploads are being processed'
} as const
