/** One file of a multipart body, held in memory. `data` is a view into the request body, which S3's `PutObject` takes as it is. */
export interface UploadedFile {
  /** The last segment of the name the client sent, read as UTF-8. The client chose it: never join it into a path unchecked. */
  readonly filename: string
  /** What the client declared; `application/octet-stream` when it declared nothing. */
  readonly contentType: string
  readonly size: number
  readonly data: Buffer
}
