import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { runCli, type CliCommand, type CliIo } from '../src/commands/command.ts'
import { createBuildCommand, BUILD_USAGE, formatBuildSummary, type BuildSummary } from '../src/commands/build-command.ts'
import { ExitCode } from '../src/exit-code.ts'
import { VERSION } from '../src/version.ts'
import type { BuildOptions } from '../src/build.ts'

function recordingIo(): { io: CliIo; out: string[]; err: string[] } {
  const out: string[] = []
  const err: string[] = []
  return { io: { out: (line) => out.push(line), err: (line) => err.push(line) }, out, err }
}

const EXAMPLE_SUMMARY: BuildSummary = {
  outfile: '/work/dist/server.mjs',
  bytes: 526336,
  gzipBytes: 86016,
  routes: [{ schemas: [{}, {}] }, { schemas: [{}] }],
  report: [
    { key: 'POST /users body', status: 'fast' },
    { key: 'GET /users/:id params', status: 'fast' },
    { key: 'GET /search query', status: 'generic', reason: 'coerce on a union' }
  ]
}

describe('runCli', () => {
  test('an unknown command prints every usage and returns Usage', async () => {
    const { io, err } = recordingIo()
    const commands: readonly CliCommand[] = [
      { name: 'build', usage: BUILD_USAGE, run: async () => ExitCode.Ok },
      { name: 'dev', usage: 'Usage: kovex dev <entry>', run: async () => ExitCode.Ok }
    ]
    assert.equal(await runCli(['nope'], commands, io), ExitCode.Usage)
    assert.deepEqual(err, [BUILD_USAGE, 'Usage: kovex dev <entry>'])
  })

  test('a registered command receives the arguments after its name', async () => {
    const { io } = recordingIo()
    const received: string[][] = []
    const commands: readonly CliCommand[] = [
      { name: 'build', usage: BUILD_USAGE, run: async (argv) => { received.push([...argv]); return ExitCode.Ok } }
    ]
    assert.equal(await runCli(['build', 'app.ts', '--out', 'x'], commands, io), ExitCode.Ok)
    assert.deepEqual(received, [['app.ts', '--out', 'x']])
  })
})

const DEV_USAGE_EXAMPLE = 'Usage: kovex dev <entry>'

function recordingCommands(): { commands: readonly CliCommand[]; ran: string[] } {
  const ran: string[] = []
  const command = (name: string, usage: string): CliCommand => ({
    name,
    usage,
    run: async () => {
      ran.push(name)
      return ExitCode.Ok
    }
  })
  return { commands: [command('build', BUILD_USAGE), command('dev', DEV_USAGE_EXAMPLE)], ran }
}

describe('runCli, help and version', () => {
  test('--help prints usage on stdout and exits 0', async () => {
    const { io, out, err } = recordingIo()
    const { commands, ran } = recordingCommands()
    assert.equal(await runCli(['--help'], commands, io), ExitCode.Ok)
    assert.deepEqual(out, [BUILD_USAGE, DEV_USAGE_EXAMPLE])
    assert.deepEqual(err, [])
    assert.deepEqual(ran, [])
  })

  test('-h is --help', async () => {
    const { io, out, err } = recordingIo()
    assert.equal(await runCli(['-h'], recordingCommands().commands, io), ExitCode.Ok)
    assert.deepEqual(out, [BUILD_USAGE, DEV_USAGE_EXAMPLE])
    assert.deepEqual(err, [])
  })

  test('build --help prints the build usage and exits 0', async () => {
    const { io, out, err } = recordingIo()
    const { commands, ran } = recordingCommands()
    assert.equal(await runCli(['build', '--help'], commands, io), ExitCode.Ok)
    assert.deepEqual(out, [BUILD_USAGE])
    assert.deepEqual(err, [])
    assert.deepEqual(ran, [], 'asking for help runs nothing')
  })

  test('dev --help prints the dev usage and exits 0', async () => {
    const { io, out } = recordingIo()
    const { commands, ran } = recordingCommands()
    assert.equal(await runCli(['dev', 'app.ts', '-h'], commands, io), ExitCode.Ok)
    assert.deepEqual(out, [DEV_USAGE_EXAMPLE])
    assert.deepEqual(ran, [])
  })

  test('--help after the -- separator is an argument, not a request for help', async () => {
    const { io, out } = recordingIo()
    const { commands, ran } = recordingCommands()
    await runCli(['build', '--', '--help'], commands, io)
    assert.deepEqual(out, [])
    assert.deepEqual(ran, ['build'])
  })

  test('--version prints the version and exits 0', async () => {
    const { io, out, err } = recordingIo()
    assert.equal(await runCli(['--version'], recordingCommands().commands, io), ExitCode.Ok)
    assert.deepEqual(out, [VERSION])
    assert.deepEqual(err, [])
  })

  test('no command still prints usage on stderr and returns Usage', async () => {
    const { io, out, err } = recordingIo()
    assert.equal(await runCli([], recordingCommands().commands, io), ExitCode.Usage)
    assert.deepEqual(out, [])
    assert.deepEqual(err, [BUILD_USAGE, DEV_USAGE_EXAMPLE])
  })
})

const CWD = '/work'
const present = { cwd: CWD, exists: (): boolean => true }

describe('runCli, unexpected failure', () => {
  test('an unexpected error from a command exits 1 with its message', async () => {
    const { io, err } = recordingIo()
    const commands: readonly CliCommand[] = [
      { name: 'build', usage: BUILD_USAGE, run: async () => { throw new Error('boom') } }
    ]
    assert.equal(await runCli(['build'], commands, io), ExitCode.Failure)
    assert.deepEqual(err, ['boom'])
  })
})

describe('build command', () => {
  test('build with no entry returns Usage and prints its usage', async () => {
    const { io, err } = recordingIo()
    const command = createBuildCommand({ ...present, build: async () => { throw new Error('not called') } })
    assert.equal(await command.run([], io), ExitCode.Usage)
    assert.deepEqual(err, [BUILD_USAGE])
  })

  test('build passes the entry, output directory and minify flag to the build', async () => {
    const { io } = recordingIo()
    const seen: BuildOptions[] = []
    const command = createBuildCommand({
      ...present,
      build: async (options) => {
        seen.push(options)
        throw new Error('stop after recording')
      }
    })
    await command.run(['app.ts', '--out', 'out-dir', '--no-minify'], io)
    assert.equal(seen[0]?.entry, '/work/app.ts')
    assert.match(seen[0]?.outDir ?? '', /out-dir$/)
    assert.equal(seen[0]?.minify, false)
  })

  test('a second positional is a usage error naming it', async () => {
    const { io, err } = recordingIo()
    let built = 0
    const command = createBuildCommand({ ...present, build: async () => { built += 1; throw new Error('should not build') } })
    assert.equal(await command.run(['a.ts', 'b.ts'], io), ExitCode.Usage)
    assert.deepEqual(err, ['Unexpected argument: b.ts', BUILD_USAGE])
    assert.equal(built, 0)
  })

  test('a failed build prints its cause and returns Failure', async () => {
    const { io, err } = recordingIo()
    const command = createBuildCommand({
      ...present,
      build: async () => {
        throw new Error('bundle failed', { cause: new Error('inner problem') })
      }
    })
    assert.equal(await command.run(['app.ts'], io), ExitCode.Failure)
    assert.deepEqual(err, ['bundle failed', 'Caused by: inner problem'])
  })
})

describe('formatBuildSummary', () => {
  test('the summary lines match the lines the build printed before the registry', () => {
    assert.deepEqual(formatBuildSummary(EXAMPLE_SUMMARY), [
      'built /work/dist/server.mjs  514 kB (84 kB gzip)',
      '2 routes, 3 schemas',
      'fast path: 2 of 3 schema parts',
      'generic: GET /search query (coerce on a union)'
    ])
  })
})

describe('build command, typecheck first', () => {
  test('a failed typecheck stops the build before it bundles anything', async () => {
    const { io, err } = recordingIo()
    const built: string[] = []
    const command = createBuildCommand({
      ...present,
      build: async (options) => { built.push(options.entry); throw new Error('should not build') },
      typecheck: () => { throw new Error('type errors') }
    })
    assert.equal(await command.run(['app.ts'], io), ExitCode.Failure)
    assert.deepEqual(built, [])
    assert.deepEqual(err, ['type errors'])
  })

  test('the typecheck receives the entry resolved against cwd', async () => {
    const { io } = recordingIo()
    const checked: string[] = []
    const command = createBuildCommand({
      ...present,
      build: async () => { throw new Error('stop after recording') },
      typecheck: (entry) => { checked.push(entry) }
    })
    await command.run(['src/app.ts'], io)
    assert.deepEqual(checked, ['/work/src/app.ts'])
  })

  test('a missing entry returns Usage, names the absolute path, and neither typechecks nor builds', async () => {
    const { io, err } = recordingIo()
    let touched = 0
    const command = createBuildCommand({
      cwd: CWD,
      exists: () => false,
      build: async () => { touched += 1; throw new Error('should not build') },
      typecheck: () => { touched += 1 }
    })
    assert.equal(await command.run(['typo.ts'], io), ExitCode.Usage)
    assert.equal(touched, 0)
    assert.deepEqual(err, ['Entry not found: /work/typo.ts', BUILD_USAGE])
  })

  test('--no-typecheck skips the typecheck', async () => {
    const { io } = recordingIo()
    let checked = 0
    const command = createBuildCommand({
      ...present,
      build: async () => { throw new Error('stop after recording') },
      typecheck: () => { checked += 1 }
    })
    await command.run(['app.ts', '--no-typecheck'], io)
    assert.equal(checked, 0)
  })
})
