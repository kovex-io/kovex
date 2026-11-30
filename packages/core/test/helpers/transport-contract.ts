import net from 'node:net'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { setImmediate as serverTurn } from 'node:timers/promises'
import { describe, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import type { BodyLimitFor, RawHandler, Responder, ResponseHeaderValue, Transport, TransportFactory } from '../../src/http/transport.ts'
import { Bytes, seconds } from '../../src/support/text/units.ts'
import { BodyBufferDefaults, ParserDefaults } from '../../src/http/defaults.ts'
import { BodyBuffer } from '../../src/http/body-buffer.ts'
import { SocketEvent } from '../../src/http/protocol.ts'
import { Kovex } from '../../src/app/app.ts'
import { route } from '../../src/routing/spec.ts'
import { createLogger } from '../../src/support/logging/logger.ts'

const LOOPBACK = '127.0.0.1'
const ANY_PORT = 0
const STATUS_OK = 200
const STATUS_CREATED = 201
const STATUS_SERVER_ERROR = 500
const CUSTOM_HEADER = 'x-contract'
const CUSTOM_VALUE = 'kept'
const REPLY_BODY = 'contract body'
const SET_COOKIE = 'set-cookie'
const COOKIE_VALUES: readonly string[] = ['a=1', 'b=2']
const RAW_REQUEST = 'GET / HTTP/1.1\r\nhost: contract\r\nconnection: close\r\n\r\n'
const SLOW_REPLY_BODY = 'finished'
const IN_FLIGHT_DELAY_MS = 100
const CONNECTION_REFUSED = 'ECONNREFUSED'
const STATUS_TOO_LARGE = 413
const UPLOAD_PATH = '/upload'
const OTHER_PATH = '/other'
const ROUTE_LIMIT_BYTES = 2 * Bytes.MiB
const BODY_ABOVE_DEFAULT_BYTES = 1.5 * Bytes.MiB
const BODY_OVER_DEFAULT_BYTES = Bytes.MiB + 1
const BODY_OVER_ROUTE_LIMIT_BYTES = ROUTE_LIMIT_BYTES + 1
const DECLARED_OVER_ROUTE_LIMIT_BYTES = 3 * Bytes.MiB
const SHORT_BODY_BYTES = 10
const LIMIT_CHUNK_BYTES = 512 * Bytes.KiB
const CHUNKS_AT_LIMIT = ROUTE_LIMIT_BYTES / LIMIT_CHUNK_BYTES
const CHUNKS_OVER_LIMIT = CHUNKS_AT_LIMIT + 1
const REPLY_DEADLINE_MS = 3000
const CHUNK_BYTES = 64 * Bytes.KiB
const REFUSAL_PROBE_MS = 50
const HEX_RADIX = 16
const STREAMED_RUNS = 10
const STREAMED_DECLARED_BYTES = 8 * Bytes.MiB
const ENDLESS_DECLARED_BYTES = 256 * Bytes.MiB
// The contract pins the values the server is documented to use, so a changed default fails here instead of moving the bar with it.
const EXPECTED_DISCARD_WINDOW_MS = seconds(2)
const EXPECTED_DISCARD_LIMIT_BYTES = 4 * Bytes.MiB
const DISCARD_SLACK_MS = 1000
const SERVER_CLOSE_BAR_MS = EXPECTED_DISCARD_WINDOW_MS + DISCARD_SLACK_MS
const CLIENT_GIVE_UP_MS = seconds(6)
const DISCARD_READ_SLACK_BYTES = Bytes.MiB
const PAST_THE_DISCARD_LIMIT_BYTES = 2 * (EXPECTED_DISCARD_LIMIT_BYTES + DISCARD_READ_SLACK_BYTES)
const CHUNKED_REFUSAL_CHUNKS = 3
const CHUNKED_REFUSAL_RUNS = 5
const REFUSED_PATH = '/a'
const PIPELINED_PATH = '/second'
const TRICKLED_BODY_BYTES = 64 * Bytes.KiB
const TRICKLE_FIRST_BYTE = 'a'
const TRICKLE_MIDDLE_BYTE = 'm'
const TRICKLE_LAST_BYTE = 'z'
// One small object per received segment is several MiB for a 64 KiB trickle; a body copied into owned storage keeps the heap flat.
const TRICKLE_HEAP_BOUND_BYTES = Bytes.MiB
const IDLE_CONNECTIONS = 16
// Storage of the declared length per connection would be IDLE_CONNECTIONS MiB; storage taken only as bytes arrive is none.
const IDLE_STORAGE_BOUND_BYTES = IDLE_CONNECTIONS * BodyBufferDefaults.minimumBytes
const DECLARED_MEGABYTE = 1_000_000
const ONE_BODY_BYTE = TRICKLE_MIDDLE_BYTE
// One byte is stored in the smallest size class; a first allocation sized from the declared length would be 16 times that or more.
const ONE_BYTE_STORAGE_BOUND_BYTES = 2 * IDLE_CONNECTIONS * BodyBufferDefaults.minimumBytes
const REFUSED_APPEND_BODY = 'refused'
const ABSOLUTE_FORM_ROUTE = '/thing'
const ABSOLUTE_FORM_REQUEST = `GET http://example.test${ABSOLUTE_FORM_ROUTE} HTTP/1.1\r\nhost: example.test\r\nconnection: close\r\n\r\n`
const SMALL_ROUTE_LIMIT_BYTES = 16
// Over the route's limit and far under the transport's, so only the route's limit refuses it.
const BETWEEN_THE_LIMITS_BODY = TRICKLE_MIDDLE_BYTE.repeat(4 * SMALL_ROUTE_LIMIT_BYTES)
const ABSOLUTE_FORM_UPLOAD = `POST http://x${UPLOAD_PATH} HTTP/1.1\r\nhost: x\r\nconnection: close\r\n` +
  `content-length: ${BETWEEN_THE_LIMITS_BODY.length}\r\n\r\n${BETWEEN_THE_LIMITS_BODY}`
const OWN_JSON_ROUTE = '/own-json'
const OWN_JSON_REQUEST = `GET ${OWN_JSON_ROUTE} HTTP/1.1\r\nhost: contract\r\nconnection: close\r\n\r\n`
const HANDLER_CONTENT_TYPE = 'application/vnd.contract+json'
const CONTENT_TYPE_SPELLINGS: readonly string[] = ['Content-Type', 'CONTENT-TYPE', 'content-type']
const PROTO_SPELLING = '__PROTO__'
const PROTO_VALUE = 'z'
// Assigned on a plain object, the lower-case name sets the prototype instead of adding a key.
const PROTOTYPE_SETTER_NAME = '__proto__'
const POLLUTED_NAME = 'x-contract-polluted'
// The Kelvin sign U+212A is not a token character, but it lower-cases to the ASCII k.
const KELVIN_NAME = 'Set-CookiK'
const KELVIN_VALUE = 'a=1'
// Lower-casing leaves this name as it is, so only the writer's own check can refuse it.
const UNCHANGED_NON_TOKEN_NAME = 'bad name'
const EMPTY_NAME = ''
const UNSTORABLE_BODY_BYTES = 777
const STORAGE_FAILURE = 'contract body storage failure'
const ROUTE_LIMITS: BodyLimitFor = (_method, target) => (target === UPLOAD_PATH ? ROUTE_LIMIT_BYTES : undefined)
const STATUS_BAD_REQUEST = 400
const STATUS_TOO_MANY_FIELDS = 431
const STATUS_VERSION_NOT_SUPPORTED = 505
const CONTRACT_HOST = 'host: contract'
const CLOSE_FIELD = 'connection: close'
// The refused requests do not ask to close, so a refusal that says it closes says so on its own.
const TWO_HOSTS_REQUEST = 'GET / HTTP/1.1\r\nhost: a\r\nhost: b\r\n\r\n'
const HTTP2_REQUEST = `GET / HTTP/2.0\r\n${CONTRACT_HOST}\r\n\r\n`

const answerWithBodyLength: RawHandler = (req, res) => { res.send(STATUS_OK, {}, String(req.body.length)) }
export const answerOk: RawHandler =(_req, res) => { res.send(STATUS_OK, {}, REPLY_BODY) }
const answerWithHeaders: RawHandler = (_req, res) => { res.send(STATUS_CREATED, { [CUSTOM_HEADER]: CUSTOM_VALUE }, REPLY_BODY) }
const answerWithTwoValues: RawHandler = (_req, res) => { res.send(STATUS_OK, { [SET_COOKIE]: COOKIE_VALUES }, REPLY_BODY) }
const answerWithBodyEnds: RawHandler = (req, res) => {
  const { body } = req
  res.send(STATUS_OK, {}, `${body.length}${body.toString('latin1', 0, 1)}${body.toString('latin1', body.length - 1)}`)
}
const throwing: RawHandler = () => { throw new Error('contract handler failure') }
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

interface HandlerProgress {
  readonly entered: PromiseWithResolvers<void>
  finished: boolean
}

function answerAfterDelay(progress: HandlerProgress): RawHandler {
  return async (_req: unknown, res: Responder): Promise<void> => {
    progress.entered.resolve()
    await pause(IN_FLIGHT_DELAY_MS)
    progress.finished = true
    res.send(STATUS_OK, {}, SLOW_REPLY_BODY)
  }
}

async function started(create: TransportFactory, handler: RawHandler): Promise<{ transport: Transport; base: string; port: number }> {
  const transport = create(handler, ROUTE_LIMITS)
  const { port } = await transport.listen(ANY_PORT, LOOPBACK)
  return { transport, base: `http://${LOOPBACK}:${port}`, port }
}

function connectionIsRefused(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect(port, LOOPBACK)
    socket.on('connect', () => { socket.destroy(); resolve(false) })
    socket.on('error', (error: NodeJS.ErrnoException) => resolve(error.code === CONNECTION_REFUSED))
  })
}

async function listensOnAPort(create: TransportFactory): Promise<void> {
  const { transport, port } = await started(create, answerOk)
  await transport.close()
  assert.ok(port > 0)
}

async function answersWithWhatTheHandlerSent(create: TransportFactory): Promise<void> {
  const { transport, base } = await started(create, answerWithHeaders)
  const response = await fetch(`${base}/`)
  await transport.close()
  assert.equal(response.status, STATUS_CREATED)
  assert.equal(response.headers.get(CUSTOM_HEADER), CUSTOM_VALUE)
  assert.equal(await response.text(), REPLY_BODY)
}

function rawReply(port: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    const socket = net.connect(port, LOOPBACK, () => { socket.write(RAW_REQUEST) })
    socket.on('data', (chunk: Buffer) => { chunks.push(chunk) })
    socket.on('end', () => resolve(Buffer.concat(chunks).toString()))
    socket.on('error', reject)
  })
}

async function sendsEachValueOfAListOnItsOwnLine(create: TransportFactory): Promise<void> {
  const { transport, port } = await started(create, answerWithTwoValues)
  const raw = await rawReply(port)
  await transport.close()
  for (const value of COOKIE_VALUES) assert.ok(raw.includes(`${SET_COOKIE}: ${value}\r\n`), `no ${SET_COOKIE} line for ${value}`)
}

async function answers500AndKeepsServing(create: TransportFactory): Promise<void> {
  const { transport, base } = await started(create, throwing)
  const first = await fetch(`${base}/`)
  const second = await fetch(`${base}/`)
  await transport.close()
  assert.deepEqual([first.status, second.status], [STATUS_SERVER_ERROR, STATUS_SERVER_ERROR])
}

async function refusesConnectionsAfterClose(create: TransportFactory): Promise<void> {
  const { transport, port } = await started(create, answerOk)
  await transport.close()
  assert.equal(await connectionIsRefused(port), true)
}

async function closesTwice(create: TransportFactory): Promise<void> {
  const { transport } = await started(create, answerOk)
  await transport.close()
  await transport.close()
}

// Close is called once the handler has the request. Under load a timer can fire before the connection is accepted, and close then
// rightly drops a connection with no request in flight.
async function closeWaitsForARequestInFlight(create: TransportFactory): Promise<void> {
  const progress: HandlerProgress = { entered: Promise.withResolvers<void>(), finished: false }
  const { transport, base } = await started(create, answerAfterDelay(progress))
  const pending = fetch(`${base}/`).then((response) => response.text())
  await Promise.race([progress.entered.promise, pending])
  await transport.close()
  assert.equal(progress.finished, true, 'close resolved before the handler finished')
  assert.equal(await pending, SLOW_REPLY_BODY)
}

interface BodyPlan {
  readonly framingHeader: string
  readonly blocks: () => Iterable<string | Buffer>
}

function* dataBlocks(bytes: number): Generator<Buffer> {
  for (let sent = 0; sent < bytes; sent += CHUNK_BYTES) yield Buffer.alloc(Math.min(CHUNK_BYTES, bytes - sent))
}

// The head declares `declaredBytes`; `sentBytes` is how much of the body the client actually sends.
function fixedLength(declaredBytes: number, sentBytes: number = declaredBytes): BodyPlan {
  return { framingHeader: `content-length: ${declaredBytes}`, blocks: () => dataBlocks(sentBytes) }
}

// Each string is a chunk-size line (the first, or the one that closes the chunk before it); the data between is bytes.
function* chunkBlocks(chunkSizes: readonly number[]): Generator<string | Buffer> {
  let closing = ''
  for (const size of chunkSizes) {
    yield `${closing}${size.toString(HEX_RADIX)}\r\n`
    yield* dataBlocks(size)
    closing = '\r\n'
  }
  yield `${closing}0\r\n\r\n`
}

function chunked(chunkSizes: readonly number[]): BodyPlan {
  return { framingHeader: 'transfer-encoding: chunked', blocks: () => chunkBlocks(chunkSizes) }
}

function writeBlock(socket: net.Socket, data: string | Buffer): Promise<void> {
  return new Promise((resolve) => { socket.write(data, () => resolve()) })
}

// The body is held back until the server has had time to answer from the head alone, and in a chunked body from each chunk-size line.
async function sendPlan(socket: net.Socket, path: string, plan: BodyPlan, answered: () => boolean): Promise<void> {
  await writeBlock(socket, `POST ${path} HTTP/1.1\r\nhost: contract\r\nconnection: close\r\n${plan.framingHeader}\r\n\r\n`)
  await pause(REFUSAL_PROBE_MS)
  for (const block of plan.blocks()) {
    if (answered() || socket.destroyed) { socket.end(); return }
    await writeBlock(socket, block)
    if (typeof block === 'string') await pause(REFUSAL_PROBE_MS)
  }
}

interface PostReply {
  readonly status: number
  readonly body: string
  readonly bytesSent: number
}

const HEAD_END = '\r\n\r\n'

function statusOf(reply: string): number {
  const status = /^HTTP\/1\.1 (\d{3})/.exec(reply)?.[1]
  return status === undefined ? 0 : Number(status)
}

function bodyOf(reply: string): string {
  const headEnd = reply.indexOf(HEAD_END)
  return headEnd < 0 ? '' : reply.slice(headEnd + HEAD_END.length)
}

// A server that waits for a body it should have refused leaves the socket idle; the deadline turns that into status 0.
async function post(create: TransportFactory, path: string, plan: BodyPlan): Promise<PostReply> {
  const { transport, port } = await started(create, answerWithBodyLength)
  const reply = await new Promise<PostReply>((resolve) => {
    let text = ''
    const socket = net.connect(port, LOOPBACK, () => { void sendPlan(socket, path, plan, () => text.length > 0) })
    socket.setEncoding('latin1')
    socket.setTimeout(REPLY_DEADLINE_MS, () => { socket.destroy() })
    socket.on('data', (chunk: string) => { text += chunk })
    socket.on('error', () => undefined)
    socket.on('close', () => resolve({ status: statusOf(text), body: bodyOf(text), bytesSent: socket.bytesWritten }))
  })
  await transport.close()
  return reply
}

interface StreamedReply {
  readonly text: string
  readonly status: number
  readonly bytesSent: number
  readonly writtenAfterMs: number | undefined
  readonly server: ServerSocketLog
}

interface ServerSocketLog {
  bytesRead: number
  closedAfterMs: number | undefined
}

interface ServerSocketWatch {
  readonly log: ServerSocketLog
  readonly ended: Promise<void>
  readonly closed: Promise<void>
  stop(): void
}

// Both transports sit on a `net.Server`, so its 'connection' event hands the test the server's own socket: what the server read and when it closed.
function watchServerSocket(): ServerSocketWatch {
  const emit = net.Server.prototype.emit
  const log: ServerSocketLog = { bytesRead: 0, closedAfterMs: undefined }
  let watching = false
  const ended = Promise.withResolvers<void>()
  const closed = Promise.withResolvers<void>()
  net.Server.prototype.emit = function (this: net.Server, event: string | symbol, ...args: unknown[]): boolean {
    const [socket] = args
    if (event === 'connection' && socket instanceof net.Socket && !watching) {
      watching = true
      const connectedAt = Date.now()
      socket.once(SocketEvent.Finish, () => { ended.resolve() })
      socket.once('close', () => {
        log.bytesRead = socket.bytesRead
        log.closedAfterMs = Date.now() - connectedAt
        closed.resolve()
      })
    }
    return emit.call(this, event, ...args)
  }
  return { log, ended: ended.promise, closed: closed.promise, stop: () => { net.Server.prototype.emit = emit } }
}

function drained(socket: net.Socket): Promise<void> {
  return new Promise((resolve) => {
    const settle = (): void => { socket.off('drain', settle); socket.off('close', settle); resolve() }
    socket.once('drain', settle)
    socket.once('close', settle)
  })
}

async function streamBlocks(socket: net.Socket, blocks: Iterable<string | Buffer>): Promise<void> {
  for (const block of blocks) {
    if (socket.destroyed) return
    if (!socket.write(block)) await drained(socket)
  }
}

// The client sends the head and then the body without holding anything back, as a real upload does. It never answers the server's FIN,
// so only the server's own limits end the connection. The client gives up well after the bar the server is held to, so a server that
// never closes is measured at the client's deadline, far past the bar, and cannot pass by a few milliseconds.
type UploadSender = (port: number, plan: BodyPlan, path: string, watch: ServerSocketWatch) => Promise<StreamedReply>

async function streamUpload(create: TransportFactory, plan: BodyPlan, path: string = UPLOAD_PATH, send: UploadSender = sendUpload): Promise<StreamedReply> {
  const watch = watchServerSocket()
  try {
    const { transport, port } = await started(create, answerWithBodyLength)
    const reply = await send(port, plan, path, watch)
    await transport.close()
    return reply
  } finally {
    watch.stop()
  }
}

const uploadHead = (path: string, plan: BodyPlan): string => `POST ${path} HTTP/1.1\r\nhost: contract\r\n${plan.framingHeader}\r\n\r\n`

function sendUpload(port: number, plan: BodyPlan, path: string, watch: ServerSocketWatch): Promise<StreamedReply> {
  return new Promise<StreamedReply>((resolve) => {
    let text = ''
    let writtenAfterMs: number | undefined
    const startedAt = Date.now()
    const socket = net.connect({ port, host: LOOPBACK, allowHalfOpen: true }, () => {
      socket.write(uploadHead(path, plan))
      void streamBlocks(socket, plan.blocks()).then(() => { writtenAfterMs = Date.now() - startedAt })
    })
    const clientFinished = new Promise<void>((done) => { socket.once('end', done); socket.once('close', done) })
    const giveUp = setTimeout(() => { socket.destroy() }, CLIENT_GIVE_UP_MS)
    void Promise.all([watch.closed, clientFinished]).then(() => { socket.destroy() })
    socket.setEncoding('latin1')
    socket.on('data', (chunk: string) => { text += chunk })
    socket.on('error', () => undefined)
    socket.on('close', () => {
      clearTimeout(giveUp)
      resolve({ text, status: statusOf(text), bytesSent: socket.bytesWritten, writtenAfterMs, server: watch.log })
    })
  })
}

// The client sends every byte of the plan and then ends its side; it never answers the server's FIN before that. No clock decides the
// outcome: the reply is read once both sockets have closed, and the server's read count shows whether it stopped at the limit.
function sendUploadThenEnd(port: number, plan: BodyPlan, path: string, watch: ServerSocketWatch): Promise<StreamedReply> {
  return new Promise<StreamedReply>((resolve) => {
    let text = ''
    const socket = net.connect({ port, host: LOOPBACK, allowHalfOpen: true }, () => {
      socket.write(uploadHead(path, plan))
      void streamBlocks(socket, plan.blocks()).then(() => { socket.end() })
    })
    const clientClosed = new Promise<void>((done) => { socket.once('close', () => { done() }) })
    socket.setEncoding('latin1')
    socket.on('data', (chunk: string) => { text += chunk })
    socket.on('error', () => undefined)
    void Promise.all([watch.closed, clientClosed]).then(() => {
      resolve({ text, status: statusOf(text), bytesSent: socket.bytesWritten, writtenAfterMs: undefined, server: watch.log })
    })
  })
}

async function readsTheRefusalOfAStreamedBodyOverTheLimit(create: TransportFactory): Promise<void> {
  const statuses: number[] = []
  for (let run = 0; run < STREAMED_RUNS; run++) statuses.push((await streamUpload(create, fixedLength(STREAMED_DECLARED_BYTES))).status)
  assert.deepEqual(statuses, Array<number>(STREAMED_RUNS).fill(STATUS_TOO_LARGE))
}

async function refusesPromptlyWhenTheBodyNeverComes(create: TransportFactory): Promise<void> {
  const reply = await streamUpload(create, fixedLength(DECLARED_OVER_ROUTE_LIMIT_BYTES, SHORT_BODY_BYTES))
  assert.equal(reply.status, STATUS_TOO_LARGE)
  assert.ok(reply.text.toLowerCase().includes('connection: close'), 'the refusal does not say the connection closes')
}

async function stopsReadingAStreamThatOutlastsTheDiscardLimit(create: TransportFactory): Promise<void> {
  const reply = await streamUpload(create, fixedLength(ENDLESS_DECLARED_BYTES, PAST_THE_DISCARD_LIMIT_BYTES), UPLOAD_PATH, sendUploadThenEnd)
  assert.equal(reply.status, STATUS_TOO_LARGE)
  assert.notEqual(reply.server.closedAfterMs, undefined, 'the server socket did not close')
  assert.ok(reply.server.bytesRead <= EXPECTED_DISCARD_LIMIT_BYTES + DISCARD_READ_SLACK_BYTES, `the server read ${reply.server.bytesRead} bytes`)
}

function assertServerClosedWithinTheWindow(reply: StreamedReply): void {
  const closedAfterMs = reply.server.closedAfterMs
  assert.ok(closedAfterMs !== undefined && closedAfterMs < SERVER_CLOSE_BAR_MS, `the server socket closed after ${String(closedAfterMs)} ms`)
}

async function closesAfterTheDiscardWindowWhenTheClientGoesQuiet(create: TransportFactory): Promise<void> {
  const reply = await streamUpload(create, fixedLength(DECLARED_OVER_ROUTE_LIMIT_BYTES, SHORT_BODY_BYTES))
  assert.equal(reply.status, STATUS_TOO_LARGE)
  assertServerClosedWithinTheWindow(reply)
}

async function readsTheRefusalOfAChunkedBodyWrittenWholeBeforeTheClientReads(create: TransportFactory): Promise<void> {
  const chunks = Array<number>(CHUNKED_REFUSAL_CHUNKS).fill(Bytes.MiB)
  for (let run = 0; run < CHUNKED_REFUSAL_RUNS; run++) {
    const reply = await streamUpload(create, chunked(chunks), OTHER_PATH)
    assert.equal(reply.status, STATUS_TOO_LARGE, `run ${run} read status ${reply.status}`)
    assert.ok(reply.writtenAfterMs !== undefined && reply.writtenAfterMs < EXPECTED_DISCARD_WINDOW_MS, `the body took ${String(reply.writtenAfterMs)} ms to write`)
  }
}

async function runsNothingAfterAnOverLimitRequestOnItsConnection(create: TransportFactory): Promise<void> {
  const handled: string[] = []
  const recording: RawHandler = (req, res) => { handled.push(`${req.method} ${req.target}`); res.send(STATUS_OK, {}, REPLY_BODY) }
  const { transport, port } = await started(create, recording)
  await new Promise<void>((resolve) => {
    const socket = net.connect({ port, host: LOOPBACK, allowHalfOpen: true }, () => { void sendRefusedThenPipelined(socket) })
    const deadline = setTimeout(() => { socket.destroy() }, REPLY_DEADLINE_MS)
    socket.on('error', () => undefined)
    socket.on('close', () => { clearTimeout(deadline); resolve() })
    socket.resume()
  })
  await transport.close()
  assert.deepEqual(handled, [])
}

async function sendRefusedThenPipelined(socket: net.Socket): Promise<void> {
  const length = 2 * Bytes.MiB
  await writeBlock(socket, `POST ${REFUSED_PATH} HTTP/1.1\r\nhost: contract\r\ncontent-length: ${length}\r\n\r\n`)
  for (const block of dataBlocks(length)) await writeBlock(socket, block)
  await writeBlock(socket, `POST ${PIPELINED_PATH} HTTP/1.1\r\nhost: contract\r\ncontent-length: 0\r\n\r\n`)
  socket.end()
}

interface RefusalReadAfterClose {
  readonly closedAfterMs: number
  readonly statusAtClose: number
  readonly text: string
}

// Close starts once the server has ended its side after the refusal, the start of its discard window, not after a timer load can outrun.
async function readRefusalAfterClose(transport: Transport, port: number, watch: ServerSocketWatch): Promise<RefusalReadAfterClose> {
  let text = ''
  const connectedAt = Date.now()
  const socket = net.connect({ port, host: LOOPBACK, allowHalfOpen: true }, () => {
    socket.write(`POST ${UPLOAD_PATH} HTTP/1.1\r\nhost: contract\r\ncontent-length: ${DECLARED_OVER_ROUTE_LIMIT_BYTES}\r\n\r\n`)
  })
  socket.setEncoding('latin1')
  socket.on('error', () => undefined)
  await Promise.race([watch.ended, watch.closed])
  const closed = transport.close().then(() => ({ closedAfterMs: Date.now() - connectedAt, statusAtClose: statusOf(text) }))
  await pause(REFUSAL_PROBE_MS * 2)
  socket.on('data', (chunk: string) => { text += chunk })
  const atClose = await closed
  socket.destroy()
  return { ...atClose, text }
}

async function closeDuringTheDiscardWindowLetsTheClientReadTheRefusal(create: TransportFactory): Promise<void> {
  const watch = watchServerSocket()
  try {
    const { transport, port } = await started(create, answerWithBodyLength)
    const { closedAfterMs, statusAtClose, text } = await readRefusalAfterClose(transport, port, watch)
    assert.ok(statusAtClose === STATUS_TOO_LARGE || closedAfterMs >= EXPECTED_DISCARD_WINDOW_MS,
      `close resolved after ${closedAfterMs} ms with the refusal unread`)
    assert.equal(statusOf(text), STATUS_TOO_LARGE)
  } finally {
    watch.stop()
  }
}

async function admitsABodyAboveTheDefaultOnItsRoute(create: TransportFactory): Promise<void> {
  const reply = await post(create, UPLOAD_PATH, fixedLength(BODY_ABOVE_DEFAULT_BYTES))
  assert.equal(reply.status, STATUS_OK)
  assert.equal(reply.body, String(BODY_ABOVE_DEFAULT_BYTES))
}

async function refusesABodyOverItsRouteLimit(create: TransportFactory): Promise<void> {
  const reply = await post(create, UPLOAD_PATH, fixedLength(BODY_OVER_ROUTE_LIMIT_BYTES))
  assert.equal(reply.status, STATUS_TOO_LARGE)
  assert.ok(reply.bytesSent < BODY_OVER_ROUTE_LIMIT_BYTES, 'the body was sent in full before the refusal')
}

async function refusesADeclaredLengthOverTheLimitWithoutItsBody(create: TransportFactory): Promise<void> {
  const reply = await post(create, UPLOAD_PATH, fixedLength(DECLARED_OVER_ROUTE_LIMIT_BYTES, SHORT_BODY_BYTES))
  assert.equal(reply.status, STATUS_TOO_LARGE)
}

async function keepsTheTransportLimitWithoutARouteLimit(create: TransportFactory): Promise<void> {
  assert.equal((await post(create, OTHER_PATH, fixedLength(BODY_OVER_DEFAULT_BYTES))).status, STATUS_TOO_LARGE)
}

async function refusesAChunkedBodyOverItsRouteLimit(create: TransportFactory): Promise<void> {
  assert.equal((await post(create, UPLOAD_PATH, chunked([BODY_OVER_ROUTE_LIMIT_BYTES]))).status, STATUS_TOO_LARGE)
}

async function refusesSeveralChunksThatCrossTheRouteLimit(create: TransportFactory): Promise<void> {
  const chunks = Array<number>(CHUNKS_OVER_LIMIT).fill(LIMIT_CHUNK_BYTES)
  assert.equal((await post(create, UPLOAD_PATH, chunked(chunks))).status, STATUS_TOO_LARGE)
}

async function admitsSeveralChunksThatReachTheRouteLimitExactly(create: TransportFactory): Promise<void> {
  const reply = await post(create, UPLOAD_PATH, chunked(Array<number>(CHUNKS_AT_LIMIT).fill(LIMIT_CHUNK_BYTES)))
  assert.equal(reply.status, STATUS_OK)
  assert.equal(reply.body, String(ROUTE_LIMIT_BYTES))
}

async function looksTheLimitUpOnlyForARequestWithABody(create: TransportFactory): Promise<void> {
  let lookups = 0
  const counting: BodyLimitFor = (method, target) => { lookups += 1; return ROUTE_LIMITS(method, target) }
  const transport = create(answerWithBodyLength, counting)
  const { port } = await transport.listen(ANY_PORT, LOOPBACK)
  const base = `http://${LOOPBACK}:${port}${UPLOAD_PATH}`
  try {
    await (await fetch(base)).text()
    assert.equal(lookups, 0, 'a GET asked for a limit')
    await (await fetch(base, { method: 'POST', body: 'x' })).text()
    assert.equal(lookups, 1, 'a POST with a body must ask once')
  } finally {
    await transport.close()
  }
}

function memoryAfterCollection(): NodeJS.MemoryUsage {
  setFlagsFromString('--expose-gc')
  const collectGarbage: unknown = runInNewContext('gc')
  if (typeof collectGarbage === 'function') collectGarbage()
  return process.memoryUsage()
}

interface Trickle {
  readonly head: string
  readonly pieces: () => Iterable<string>
  readonly ending: string
}

function* trickledBodyBytes(): Generator<string> {
  yield TRICKLE_FIRST_BYTE
  for (let sent = 2; sent < TRICKLED_BODY_BYTES; sent++) yield TRICKLE_MIDDLE_BYTE
}

function* trickledChunks(): Generator<string> {
  for (const byte of trickledBodyBytes()) yield `1\r\n${byte}\r\n`
}

const trickledFixedLength: Trickle = { head: `content-length: ${TRICKLED_BODY_BYTES}`, pieces: trickledBodyBytes, ending: TRICKLE_LAST_BYTE }
const trickledChunked: Trickle = { head: 'transfer-encoding: chunked', pieces: trickledChunks, ending: `1\r\n${TRICKLE_LAST_BYTE}\r\n0\r\n\r\n` }

// Each piece waits for its write and for the server's turn to read it, so the server reads the body a segment at a time. The heap is read while all but the last byte is held.
async function trickle(create: TransportFactory, plan: Trickle): Promise<{ reply: string; heldHeapBytes: number }> {
  const { transport, port } = await started(create, answerWithBodyEnds)
  const socket = net.connect(port, LOOPBACK)
  socket.setNoDelay(true)
  socket.setEncoding('latin1')
  let reply = ''
  socket.on('data', (chunk: string) => { reply += chunk })
  const closed = new Promise<void>((resolve) => { socket.on('close', () => resolve()) })
  const idleHeap = memoryAfterCollection().heapUsed
  await writeBlock(socket, `POST / HTTP/1.1\r\nhost: contract\r\nconnection: close\r\n${plan.head}\r\n\r\n`)
  for (const piece of plan.pieces()) {
    await writeBlock(socket, piece)
    await serverTurn()
  }
  const heldHeapBytes = memoryAfterCollection().heapUsed - idleHeap
  socket.write(plan.ending)
  await closed
  await transport.close()
  return { reply, heldHeapBytes }
}

async function assertTrickleHeldNearItsSize(create: TransportFactory, plan: Trickle): Promise<void> {
  const { reply, heldHeapBytes } = await trickle(create, plan)
  assert.equal(statusOf(reply), STATUS_OK)
  assert.equal(bodyOf(reply), `${TRICKLED_BODY_BYTES}${TRICKLE_FIRST_BYTE}${TRICKLE_LAST_BYTE}`)
  assert.ok(heldHeapBytes < TRICKLE_HEAP_BOUND_BYTES, `a ${TRICKLED_BODY_BYTES}-byte body held ${heldHeapBytes} bytes of heap`)
}

// A backing store is outside the V8 heap, so the storage a body holds shows in arrayBuffers, not heapUsed.
async function holdsNoStorageForADeclaredBodyNotSent(create: TransportFactory): Promise<void> {
  const { transport, port } = await started(create, answerOk)
  const idle = memoryAfterCollection().arrayBuffers
  const sockets = Array.from({ length: IDLE_CONNECTIONS }, () => net.connect(port, LOOPBACK))
  try {
    await Promise.all(sockets.map((socket) => writeBlock(socket, `POST / HTTP/1.1\r\nhost: contract\r\ncontent-length: ${Bytes.MiB}\r\n\r\n`)))
    await pause(REFUSAL_PROBE_MS)
    const held = memoryAfterCollection().arrayBuffers - idle
    assert.ok(held <= IDLE_STORAGE_BOUND_BYTES, `${IDLE_CONNECTIONS} connections that declared ${Bytes.MiB} bytes and sent none hold ${held} bytes`)
  } finally {
    for (const socket of sockets) socket.destroy()
    await transport.close()
  }
}

async function storesOneBodyByteInTheSmallestSizeClass(create: TransportFactory): Promise<void> {
  const { transport, port } = await started(create, answerOk)
  const idle = memoryAfterCollection().arrayBuffers
  const sockets = Array.from({ length: IDLE_CONNECTIONS }, () => net.connect(port, LOOPBACK))
  try {
    const head = `POST / HTTP/1.1\r\nhost: contract\r\ncontent-length: ${DECLARED_MEGABYTE}\r\n\r\n`
    await Promise.all(sockets.map((socket) => writeBlock(socket, `${head}${ONE_BODY_BYTE}`)))
    await pause(REFUSAL_PROBE_MS)
    const held = memoryAfterCollection().arrayBuffers - idle
    assert.ok(held <= ONE_BYTE_STORAGE_BOUND_BYTES, `${IDLE_CONNECTIONS} connections that declared ${DECLARED_MEGABYTE} bytes and sent one hold ${held} bytes`)
  } finally {
    for (const socket of sockets) socket.destroy()
    await transport.close()
  }
}

async function refusesABodyItsBufferRefuses(create: TransportFactory): Promise<void> {
  const refusing = mock.method(BodyBuffer.prototype, 'append', (): boolean => false)
  const { transport, port } = await started(create, answerWithBodyLength)
  try {
    const request = `POST / HTTP/1.1\r\nhost: contract\r\nconnection: close\r\ncontent-length: ${REFUSED_APPEND_BODY.length}\r\n\r\n${REFUSED_APPEND_BODY}`
    assert.equal(statusOf(await exchange(port, request)), STATUS_TOO_LARGE)
  } finally {
    refusing.mock.restore()
    await transport.close()
  }
}

async function exchangeWithApp(create: TransportFactory, register: (app: Kovex) => void, request: string): Promise<string> {
  const app = new Kovex({ handleSignals: false, banner: false, logger: createLogger({ level: 'silent' }), transport: create })
  register(app)
  const { port } = await app.listen(ANY_PORT, LOOPBACK)
  try {
    return await exchange(port, request)
  } finally {
    await app.close()
  }
}

async function routesAnAbsoluteFormTargetByItsPath(create: TransportFactory): Promise<void> {
  const reply = await exchangeWithApp(create, (app) => { app.get(ABSOLUTE_FORM_ROUTE, () => REPLY_BODY) }, ABSOLUTE_FORM_REQUEST)
  assert.equal(statusOf(reply), STATUS_OK)
  assert.equal(bodyOf(reply), REPLY_BODY)
}

async function appliesTheRouteLimitToAnAbsoluteFormTarget(create: TransportFactory): Promise<void> {
  const register = (app: Kovex): void => { app.post(UPLOAD_PATH, route({ bodyLimit: SMALL_ROUTE_LIMIT_BYTES }), () => REPLY_BODY) }
  assert.equal(statusOf(await exchangeWithApp(create, register, ABSOLUTE_FORM_UPLOAD)), STATUS_TOO_LARGE)
}

function ownJsonReplyWith(name: string, value: ResponseHeaderValue): (app: Kovex) => void {
  return (app) => {
    app.get(OWN_JSON_ROUTE, (ctx) => {
      const reply = ctx.json({ ok: true })
      reply.headers[name] = value
      return reply
    })
  }
}

async function sendsOneContentTypeForAnOwnJsonReply(create: TransportFactory): Promise<void> {
  for (const spelling of CONTENT_TYPE_SPELLINGS) {
    const reply = await exchangeWithApp(create, ownJsonReplyWith(spelling, HANDLER_CONTENT_TYPE), OWN_JSON_REQUEST)
    assert.deepEqual(reply.match(/^content-type: .*$/gim), [`content-type: ${HANDLER_CONTENT_TYPE}`], spelling)
  }
}

async function sendsAProtoNamedHeaderAsOneHeader(create: TransportFactory): Promise<void> {
  const reply = await exchangeWithApp(create, ownJsonReplyWith(PROTO_SPELLING, [PROTO_VALUE]), OWN_JSON_REQUEST)
  assert.doesNotMatch(reply, /^0:/m)
  assert.deepEqual(reply.match(/^__proto__: .*$/gim), [`__proto__: ${PROTO_VALUE}`])
}

async function writesNoIndexLineForAPrototypeSetOnTheHeaders(create: TransportFactory): Promise<void> {
  const reply = await exchangeWithApp(create, ownJsonReplyWith(PROTOTYPE_SETTER_NAME, [PROTO_VALUE]), OWN_JSON_REQUEST)
  assert.doesNotMatch(reply, /^0:/m)
  assert.doesNotMatch(reply, /^__proto__:/im)
}

async function writesNoHeaderFromAnEnumerableObjectPrototypeKey(create: TransportFactory): Promise<void> {
  Object.defineProperty(Object.prototype, POLLUTED_NAME, { value: PROTO_VALUE, enumerable: true, configurable: true })
  try {
    const reply = await exchangeWithApp(create, ownJsonReplyWith(CUSTOM_HEADER, CUSTOM_VALUE), OWN_JSON_REQUEST)
    assert.doesNotMatch(reply, new RegExp(`^${POLLUTED_NAME}:`, 'im'))
  } finally {
    Reflect.deleteProperty(Object.prototype, POLLUTED_NAME)
  }
}

async function refusesALowerCaseNameThatIsNotAToken(create: TransportFactory): Promise<void> {
  const reply = await exchangeWithApp(create, ownJsonReplyWith(UNCHANGED_NON_TOKEN_NAME, KELVIN_VALUE), OWN_JSON_REQUEST)
  assert.doesNotMatch(reply, /^bad name:/im)
  assert.equal(statusOf(reply), STATUS_SERVER_ERROR)
}

async function refusesAnEmptyName(create: TransportFactory): Promise<void> {
  const reply = await exchangeWithApp(create, ownJsonReplyWith(EMPTY_NAME, KELVIN_VALUE), OWN_JSON_REQUEST)
  assert.equal(statusOf(reply), STATUS_SERVER_ERROR)
}

async function refusesANameThatIsATokenOnlyOnceLowerCased(create: TransportFactory): Promise<void> {
  const reply = await exchangeWithApp(create, ownJsonReplyWith(KELVIN_NAME, KELVIN_VALUE), OWN_JSON_REQUEST)
  assert.doesNotMatch(reply, /^set-cooki/im)
  assert.equal(statusOf(reply), STATUS_SERVER_ERROR)
}

/** A GET whose head has `fieldCount` field lines: `leading`, then numbered padding fields, then `trailing`. */
export function requestWithFields(fieldCount: number, leading: readonly string[], trailing: readonly string[] = []): string {
  const padding = Array.from({ length: fieldCount - leading.length - trailing.length }, (_, index) => `x-pad-${index}: v`)
  return `GET / HTTP/1.1\r\n${[...leading, ...padding, ...trailing].join('\r\n')}\r\n\r\n`
}

interface Refusal {
  readonly status: number
  readonly saysClose: boolean
  readonly closed: boolean
}

const CLOSING_REFUSAL = { saysClose: true, closed: true } as const

async function refusalOf(create: TransportFactory, request: string): Promise<Refusal> {
  const { transport, port } = await started(create, answerOk)
  try {
    const { reply, closedByServer } = await exchangeUntilClose(port, request)
    return { status: statusOf(reply), saysClose: reply.toLowerCase().includes(CLOSE_FIELD), closed: closedByServer }
  } finally {
    await transport.close()
  }
}

async function refusesOneFieldOverTheDefaultLimit(create: TransportFactory): Promise<void> {
  const refusal = await refusalOf(create, requestWithFields(ParserDefaults.maxHeaders + 1, [CONTRACT_HOST]))
  assert.deepEqual(refusal, { status: STATUS_TOO_MANY_FIELDS, ...CLOSING_REFUSAL })
}

async function servesExactlyTheDefaultLimitOfFields(create: TransportFactory): Promise<void> {
  const { transport, port } = await started(create, answerOk)
  try {
    const reply = await exchange(port, requestWithFields(ParserDefaults.maxHeaders, [CONTRACT_HOST, CLOSE_FIELD]))
    assert.equal(statusOf(reply), STATUS_OK)
  } finally {
    await transport.close()
  }
}

async function refusesTwoHostFields(create: TransportFactory): Promise<void> {
  assert.deepEqual(await refusalOf(create, TWO_HOSTS_REQUEST), { status: STATUS_BAD_REQUEST, ...CLOSING_REFUSAL })
}

async function refusesAnHttp2RequestLine(create: TransportFactory): Promise<void> {
  assert.deepEqual(await refusalOf(create, HTTP2_REQUEST), { status: STATUS_VERSION_NOT_SUPPORTED, ...CLOSING_REFUSAL })
}

interface Exchange {
  readonly reply: string
  readonly closedByServer: boolean
}

// The server closed the connection when it ended or reset it; a socket the deadline destroyed was left open.
function exchangeUntilClose(port: number, request: string): Promise<Exchange> {
  return new Promise((resolve) => {
    let reply = ''
    let closedByServer = false
    const socket = net.connect(port, LOOPBACK, () => { socket.write(request) })
    socket.setEncoding('latin1')
    socket.setTimeout(REPLY_DEADLINE_MS, () => { socket.destroy() })
    socket.on('data', (chunk: string) => { reply += chunk })
    socket.on('end', () => { closedByServer = true })
    socket.on('error', () => { closedByServer = true })
    socket.on('close', () => resolve({ reply, closedByServer }))
  })
}

async function exchange(port: number, request: string): Promise<string> {
  return (await exchangeUntilClose(port, request)).reply
}

// Only an allocation of the body's own size fails, so the rest of the server allocates as usual.
async function postWhileBodyStorageFails(port: number): Promise<string> {
  const allocUnsafe = Buffer.allocUnsafe
  const failing = mock.method(Buffer, 'allocUnsafe', (size: number): Buffer => {
    if (size === UNSTORABLE_BODY_BYTES) throw new RangeError(STORAGE_FAILURE)
    return allocUnsafe(size)
  })
  try {
    const body = TRICKLE_MIDDLE_BYTE.repeat(UNSTORABLE_BODY_BYTES)
    return await exchange(port, `POST / HTTP/1.1\r\nhost: contract\r\nconnection: close\r\ncontent-length: ${UNSTORABLE_BODY_BYTES}\r\n\r\n${body}`)
  } finally {
    failing.mock.restore()
  }
}

async function answers500WhenTheBodyCannotBeStored(create: ReportingTransportFactory): Promise<void> {
  const reported: unknown[] = []
  const transport = create(answerWithBodyLength, (err) => { reported.push(err) })
  const { port } = await transport.listen(ANY_PORT, LOOPBACK)
  try {
    assert.equal(statusOf(await postWhileBodyStorageFails(port)), STATUS_SERVER_ERROR)
    assert.ok(reported.some((err) => err instanceof RangeError && err.message === STORAGE_FAILURE), 'the failure was not reported')
    assert.equal(statusOf(await exchange(port, RAW_REQUEST)), STATUS_OK)
  } finally {
    await transport.close()
  }
}

export type ReportingTransportFactory = (handler: RawHandler, onError: (err: unknown) => void) => Transport

/** A transport that cannot store a body answers 500, reports why, and keeps serving. */
export function bodyStorageFailureContract(name: string, create: ReportingTransportFactory): void {
  describe(name, () => {
    test('a body whose storage cannot be allocated is answered 500, reported, and the server keeps serving', () => answers500WhenTheBodyCannotBeStored(create))
  })
}

/** Every Transport answers, fails, closes and drains the same way. */
export function transportContract(name: string, create: TransportFactory): void {
  describe(name, () => {
    test('listen on port 0 resolves with a port above 0', () => listensOnAPort(create))
    test('a GET is answered with the status, headers and body the handler sent', () => answersWithWhatTheHandlerSent(create))
    test('a header with two values is sent as two header lines', () => sendsEachValueOfAListOnItsOwnLine(create))
    test('a handler that throws is answered with 500 and the server keeps serving', () => answers500AndKeepsServing(create))
    test('close resolves, and a new connection is then refused', () => refusesConnectionsAfterClose(create))
    test('close twice resolves twice', () => closesTwice(create))
    test('close waits for a request that is in flight', () => closeWaitsForARequestInFlight(create))
    test('a body above the default limit reaches the handler on a route whose limit admits it', () => admitsABodyAboveTheDefaultOnItsRoute(create))
    test("a body over the route's limit is answered 413", () => refusesABodyOverItsRouteLimit(create))
    test("a path without its own limit keeps the transport's limit", () => keepsTheTransportLimitWithoutARouteLimit(create))
    test('a declared length over the route limit is answered 413 without waiting for the body', () => refusesADeclaredLengthOverTheLimitWithoutItsBody(create))
    test('a streamed body over the limit is refused with a 413 the client reads, every time', () => readsTheRefusalOfAStreamedBodyOverTheLimit(create))
    test('a refusal says the connection closes, and a declared length with no body is still refused at once', () => refusesPromptlyWhenTheBodyNeverComes(create))
    test('a stream that outlasts the discard limit is cut off', () => stopsReadingAStreamThatOutlastsTheDiscardLimit(create))
    test('a client that goes quiet after a refusal is closed within the discard window', () => closesAfterTheDiscardWindowWhenTheClientGoesQuiet(create))
    test('a chunked body over the limit, written whole before the client reads, is refused with a 413 the client reads, every time', () => readsTheRefusalOfAChunkedBodyWrittenWholeBeforeTheClientReads(create))
    test('nothing pipelined after an over-limit request is run', () => runsNothingAfterAnOverLimitRequestOnItsConnection(create))
    test('a close during the discard window lets the client read the refusal', () => closeDuringTheDiscardWindowLetsTheClientReadTheRefusal(create))
    test('the limit is looked up once for a request with a body and not for a GET', () => looksTheLimitUpOnlyForARequestWithABody(create))
    test("a chunked body over the route's limit is answered 413", () => refusesAChunkedBodyOverItsRouteLimit(create))
    test("several chunks that cross the route's limit are answered 413", () => refusesSeveralChunksThatCrossTheRouteLimit(create))
    test("several chunks that reach the route's limit exactly reach the handler", () => admitsSeveralChunksThatReachTheRouteLimitExactly(create))
    test('a body sent one byte at a time is held in one buffer of its declared length', () => assertTrickleHeldNearItsSize(create, trickledFixedLength))
    test('a chunked body sent one byte at a time keeps a bounded number of segments', () => assertTrickleHeldNearItsSize(create, trickledChunked))
    test('a body declared but not sent holds no more than the minimum storage', () => holdsNoStorageForADeclaredBodyNotSent(create))
    test("one body byte against a declared 1 MB body allocates at most the first chunk's size class", () => storesOneBodyByteInTheSmallestSizeClass(create))
    test('an append past the limit is refused with 413', () => refusesABodyItsBufferRefuses(create))
    test('GET http://example.test/thing reaches /thing', () => routesAnAbsoluteFormTargetByItsPath(create))
    test("POST http://x/upload is held to the /upload route's body limit", () => appliesTheRouteLimitToAnAbsoluteFormTarget(create))
    test('a handler that sets Content-Type on its own ctx.json reply sends one Content-Type', () => sendsOneContentTypeForAnOwnJsonReply(create))
    test('a reply header named __PROTO__ with a list goes out as one __proto__ line and no index line', () => sendsAProtoNamedHeaderAsOneHeader(create))
    test('a reply header name with the Kelvin sign is not sent, and the reply is a 500', () => refusesANameThatIsATokenOnlyOnceLowerCased(create))
    test('a lower-case reply header name that is not a token is not sent, and the reply is a 500', () => refusesALowerCaseNameThatIsNotAToken(create))
    test('an empty reply header name is refused with a 500', () => refusesAnEmptyName(create))
    test('a lower-case __proto__ assigned on a ctx.json reply writes no index line and no __proto__ line', () => writesNoIndexLineForAPrototypeSetOnTheHeaders(create))
    test('an enumerable key on Object.prototype does not become a reply header', () => writesNoHeaderFromAnEnumerableObjectPrototypeKey(create))
    test('a request with one header more than the default maxHeaders gets 431 and the connection closes', () => refusesOneFieldOverTheDefaultLimit(create))
    test('a request with exactly the default maxHeaders headers is served', () => servesExactlyTheDefaultLimitOfFields(create))
    test('a request with two Host headers gets 400', () => refusesTwoHostFields(create))
    test('an HTTP/2.0 request line gets 505', () => refusesAnHttp2RequestLine(create))
  })
}
