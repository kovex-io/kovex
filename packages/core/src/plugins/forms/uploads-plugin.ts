import type { Plugin } from '../../app/plugin.ts'
import { Phase } from '../../app/request/pipeline.ts'
import type { Ctx } from '../../context/ctx.ts'
import type { Reply } from '../../context/reply.ts'
import { BODY_KEY, type RouteMeta } from '../../routing/spec.ts'
import { ErrorCode } from '../../support/errors/error-code.ts'
import { HttpError } from '../../support/errors/errors.ts'
import { HttpHeader } from '../../support/http/http-header.ts'
import { mediaTypeOf } from '../../support/http/media-range.ts'
import { MediaType } from '../../support/http/media-type.ts'
import { holdsFile } from '../../support/schema/file-schema.ts'
import { HttpStatus } from '../../support/http/status.ts'
import { UploadDefaults } from './form-limits.ts'
import { UploadsMessage } from './forms-messages.ts'

export interface UploadsConfig {
  /** Most multipart requests handled at once; the next one is answered 503. Default 16. */
  maxConcurrent?: number
}

const PLUGIN_NAME = 'uploads'
const BUSY_RETRY_AFTER_SECONDS = 1

class UploadSlots {
  readonly #capacity: number
  #active = 0

  constructor(capacity: number) {
    if (!Number.isInteger(capacity) || capacity < 1) throw new RangeError(UploadsMessage.invalidMaxConcurrent)
    this.#capacity = capacity
  }

  tryAcquire(): boolean {
    if (this.#active >= this.#capacity) return false
    this.#active += 1
    return true
  }

  release(): void {
    this.#active -= 1
  }
}

const isMultipart = (ctx: Ctx): boolean => mediaTypeOf(ctx.headers[HttpHeader.ContentType] ?? '') === MediaType.Multipart

const declaresUpload = (meta: RouteMeta | undefined): boolean => holdsFile(meta?.[BODY_KEY])

function busyReply(ctx: Ctx): Reply {
  const headers = { [HttpHeader.RetryAfter]: String(BUSY_RETRY_AFTER_SECONDS) }
  return ctx.fail(new HttpError(HttpStatus.ServiceUnavailable, UploadsMessage.busy, { code: ErrorCode.UploadsBusy, headers }))
}

/**
 * Limits how many multipart requests to routes that declare a file the application handles at once, so that held-in-memory files cannot exhaust it.
 * A request counts from the start of the pipeline to its reply. A body still arriving is not counted: the transport
 * has not handed it over yet, so its size is bounded by the route's body limit, not by this plugin.
 */
export const Uploads: Plugin<UploadsConfig | void> = {
  name: PLUGIN_NAME,
  install(app, config) {
    const slots = new UploadSlots(config?.maxConcurrent ?? UploadDefaults.maxConcurrent)
    app.declareError({ status: HttpStatus.ServiceUnavailable, appliesTo: (route) => declaresUpload(route.meta) })
    app.intercept(Phase.Setup, async (ctx, next) => {
      if (!isMultipart(ctx) || !declaresUpload(ctx.route?.meta)) return next()
      if (!slots.tryAcquire()) return busyReply(ctx)
      try {
        return await next()
      } finally {
        slots.release()
      }
    })
  }
}
