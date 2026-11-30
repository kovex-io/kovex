import type net from 'node:net'
import { RefusalDefaults } from './defaults.ts'
import { SocketEvent } from './protocol.ts'

/**
 * Ends the reply and keeps reading, dropping what arrives, until the client closes, sends more than the limit or the window passes.
 * Closing at once with the body unread resets the connection and the client may never read the refusal.
 */
export function discardRefusedBody(socket: net.Socket): void {
  let discarded = 0
  const window = setTimeout(() => { socket.destroy() }, RefusalDefaults.discardWindowMs)
  socket.once(SocketEvent.Close, () => { clearTimeout(window) })
  socket.on(SocketEvent.Data, (chunk: Buffer) => {
    discarded += chunk.length
    if (discarded > RefusalDefaults.discardLimitBytes) socket.destroy()
  })
  socket.resume()
  socket.end()
}
