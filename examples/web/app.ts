// Run with: pnpm kovex dev examples/web/app.ts
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { Bytes, Kovex, HttpStatus, route, t } from '../../packages/core/src/index.ts'
import { Auth } from '../../packages/core/src/plugins/auth/index.ts'
import { ContentNegotiation, jsonCodec } from '../../packages/core/src/plugins/content-negotiation/index.ts'
import { Uploads, fileField, formCodec, multipartCodec, type UploadedFile } from '../../packages/core/src/plugins/forms/index.ts'
import { Session, createSessionStrategy, csrfTokenOf, logIn, logOut } from '../../packages/core/src/plugins/session/index.ts'
import { Static } from '../../packages/core/src/plugins/static/index.ts'
import { Validation } from '../../packages/core/src/plugins/validation/index.ts'

const API_PREFIX = '/api'
const AVATAR_MAX_BYTES = Bytes.MiB * 5
// The multipart boundaries, part headers and the other form fields come on top of the file itself.
const AVATAR_OVERHEAD_BYTES = Bytes.KiB * 64
const AVATAR_TYPES = ['image/png', 'image/jpeg']
// Published in this repository, so it is only ever used when the app runs in development.
const DEVELOPMENT_SECRET = 'a-development-secret-of-at-least-32-bytes'
const SESSION_SECRET_VARIABLE = 'SESSION_SECRET'

const WebExampleMessage = {
  missingSessionSecret: `${SESSION_SECRET_VARIABLE} must be set outside development: the published development secret would let anyone forge a session`
} as const

interface WebAppOptions {
  readonly dev?: boolean
  readonly env?: Readonly<Record<string, string | undefined>>
}

// A stand-in for S3: a real app would send `file.data`, a Buffer, to PutObject and keep only the key.
const avatars = new Map<string, UploadedFile>()

const login = route({ body: t.Object({ name: t.String({ minLength: 1, maxLength: 64 }) }) })
const me = route({ auth: true })
const uploadAvatar = route({
  auth: true,
  bodyLimit: AVATAR_MAX_BYTES + AVATAR_OVERHEAD_BYTES,
  body: t.Object({ avatar: fileField({ maxBytes: AVATAR_MAX_BYTES, types: AVATAR_TYPES }) })
})

export function createWebApp(options: WebAppOptions = {}): Kovex {
  const app = new Kovex(options.dev === undefined ? {} : { dev: options.dev })
  const sessionSecret = options.env?.[SESSION_SECRET_VARIABLE] ?? (app.dev ? DEVELOPMENT_SECRET : undefined)
  if (sessionSecret === undefined) throw new Error(WebExampleMessage.missingSessionSecret)
  app.install(Static, { root: path.resolve(import.meta.dirname, 'public'), spa: { exclude: [API_PREFIX] } })
  app.install(ContentNegotiation, { codecs: [jsonCodec, formCodec(), multipartCodec()] })
  app.install(Validation, { coerce: true })
  app.install(Session, { secrets: [sessionSecret] })
  app.install(Auth, { strategies: [createSessionStrategy()] })
  app.install(Uploads)

  app.post(`${API_PREFIX}/login`, login, (ctx) => {
    logIn(ctx, { subject: ctx.body.name, claims: {} })
    return { name: ctx.body.name }
  })
  app.post(`${API_PREFIX}/logout`, (ctx) => {
    logOut(ctx)
    return ctx.reply(HttpStatus.NoContent)
  })
  app.get(`${API_PREFIX}/me`, me, (ctx) => ({ me: ctx.state.principal }))
  app.get(`${API_PREFIX}/csrf`, (ctx) => ({ token: csrfTokenOf(ctx) }))
  app.post(`${API_PREFIX}/avatar`, uploadAvatar, (ctx) => {
    const id = randomUUID()
    avatars.set(id, ctx.body.avatar)
    return ctx.reply(HttpStatus.Created, { id, size: ctx.body.avatar.size })
  })
  return app
}

export default createWebApp({ env: process.env })
