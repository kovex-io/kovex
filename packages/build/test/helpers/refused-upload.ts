import net from 'node:net'
import { HttpMethod, HttpHeader } from '@kovex/core'

const REPLY_DEADLINE_MS = 10_000
const STATUS_LINE = /^HTTP\/1\.1 (\d{3})/
const LATIN1 = 'latin1'

// Sends only the head of an upload that declares `declaredBytes` and returns the status the server answers before any body is sent.
// A server that refuses a body closes without reading it, so a client that keeps writing is reset and loses the answer.
export function statusForDeclaredUpload(port: number, host: string, path: string, declaredBytes: number): Promise<number> {
  return new Promise((resolve, reject) => {
    let reply = ''
    const head = `${HttpMethod.POST} ${path} HTTP/1.1\r\n${HttpHeader.Host}: ${host}\r\n${HttpHeader.ContentLength}: ${declaredBytes}\r\n${HttpHeader.Connection}: close\r\n\r\n`
    const socket = net.connect(port, host, () => { socket.write(head) })
    socket.setEncoding(LATIN1)
    socket.setTimeout(REPLY_DEADLINE_MS, () => { socket.destroy(new Error('no status line before the deadline')) })
    socket.on('data', (chunk: string) => {
      reply += chunk
      const status = STATUS_LINE.exec(reply)?.[1]
      if (status === undefined) return
      socket.destroy()
      resolve(Number(status))
    })
    socket.on('error', reject)
    socket.on('close', () => reject(new Error('closed without a status line')))
  })
}
