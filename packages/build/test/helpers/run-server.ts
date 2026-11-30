import { spawn } from 'node:child_process'
import { present } from '../../../../test-support/values.ts'

function listeningPort(text: string): number | undefined {
  try {
    const parsed = JSON.parse(text)
    return parsed.msg === 'listening' && typeof parsed.port === 'number' ? parsed.port : undefined
  } catch {
    return undefined
  }
}

export async function runServer(
  file: string,
  extraNodeArgs: string[] = [],
  env?: NodeJS.ProcessEnv
): Promise<{ url: string; stop: () => Promise<void> }> {
  const child = spawn('node', [...extraNodeArgs, file], {
    // The readiness check reads the structured listening line, so this helper asks for JSON logs.
    env: { ...process.env, PORT: '0', NODE_ENV: 'production', KOVEX_LOG_FORMAT: 'json', ...env },
    stdio: ['ignore', 'pipe', 'pipe']
  })

  let port = 0
  let resolved = false

  const portPromise = new Promise<number>((resolve, reject) => {
    const timeout = setTimeout(() => {
      if (!resolved) {
        reject(new Error('Server did not print listening log within timeout'))
      }
    }, 10000)

    present(child.stdout).on('data', (line) => {
      if (resolved) return
      // The banner shares a chunk with the log lines, so each line is parsed on its own.
      for (const text of line.toString().split('\n')) {
        const port = listeningPort(text)
        if (port === undefined) continue
        resolved = true
        clearTimeout(timeout)
        resolve(port)
        return
      }
    })

    child.on('error', (err) => {
      if (!resolved) {
        resolved = true
        clearTimeout(timeout)
        reject(err)
      }
    })

    let stderr = ''
    present(child.stderr).on('data', (chunk) => { stderr += chunk.toString() })

    child.on('exit', (code) => {
      if (!resolved) {
        resolved = true
        clearTimeout(timeout)
        reject(new Error(`Server exited with code ${code}: ${stderr.trim()}`))
      }
    })
  })

  // A child that already exited emits no second exit event, so waiting for one would never end.
  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return
    child.kill()
    await new Promise(r => child.on('exit', r))
  }

  try {
    port = await portPromise
  } catch (err) {
    await stop()
    throw err
  }

  return { url: `http://127.0.0.1:${port}`, stop }
}