import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { join, sep } from 'node:path'
import { classify, createDefaultRules, RESTART_FILES } from '../src/dev/classify.ts'

const EVERY_FILE_LOADED = (): boolean => true
const NO_FILE_LOADED = (): boolean => false
const PROJECT_ROOT = '/project'
const ENTRY_PATH = '/project/entry.ts'

describe('classify', () => {
  const rules = createDefaultRules({ root: PROJECT_ROOT, entryPath: ENTRY_PATH, isLoaded: EVERY_FILE_LOADED })

  test('node_modules is ignored', () => {
    assert.equal(classify('/project/node_modules/foo/bar.ts', rules), 'ignore')
    assert.equal(classify('/project/node_modules/.cache/file.js', rules), 'ignore')
  })

  test('.git is ignored', () => {
    assert.equal(classify('/project/.git/config', rules), 'ignore')
    assert.equal(classify('/project/.git/HEAD', rules), 'ignore')
  })

  test('.kovex is ignored', () => {
    assert.equal(classify('/project/.kovex/cache.json', rules), 'ignore')
  })

  test('dist is ignored', () => {
    assert.equal(classify('/project/dist/server.mjs', rules), 'ignore')
    assert.equal(classify('/project/dist/sub/file.js', rules), 'ignore')
  })

  test('package.json triggers restart', () => {
    assert.equal(classify('/project/package.json', rules), 'restart')
    assert.equal(classify('/project/sub/package.json', rules), 'restart')
  })

  test('tsconfig.json triggers restart', () => {
    assert.equal(classify('/project/tsconfig.json', rules), 'restart')
    assert.equal(classify('/project/tsconfig.app.json', rules), 'restart')
    assert.equal(classify('/project/tsconfig.build.json', rules), 'restart')
  })

  test('.env files trigger restart', () => {
    assert.equal(classify('/project/.env', rules), 'restart')
    assert.equal(classify('/project/.env.local', rules), 'restart')
    assert.equal(classify('/project/.env.production', rules), 'restart')
  })

  test('kovex.config files trigger restart', () => {
    assert.equal(classify('/project/kovex.config.ts', rules), 'restart')
    assert.equal(classify('/project/kovex.config.js', rules), 'restart')
    assert.equal(classify('/project/kovex.config.mjs', rules), 'restart')
  })

  test('a file named like the entry in another directory is hot', () => {
    assert.equal(classify('/project/src/entry.ts', rules), 'hot')
  })

  test('a loaded .ts file is hot', () => {
    assert.equal(classify('/project/src/routes.ts', rules), 'hot')
    assert.equal(classify('/project/src/app.ts', rules), 'hot')
  })

  test('loaded JavaScript files are hot', () => {
    assert.equal(classify('/project/src/utils.js', rules), 'hot')
    assert.equal(classify('/project/src/config.mjs', rules), 'hot')
  })

  test('loaded JSON files are hot', () => {
    assert.equal(classify('/project/data/config.json', rules), 'hot')
  })

  test('unknown extensions are ignored', () => {
    assert.equal(classify('/project/README.md', rules), 'ignore')
    assert.equal(classify('/project/style.css', rules), 'ignore')
    assert.equal(classify('/project/image.png', rules), 'ignore')
  })

  test('rule ordering: restart rules checked before hot', () => {
    assert.equal(classify('/project/package.json', rules), 'restart')
  })

  test('ignored paths never emit even with hot extension', () => {
    assert.equal(classify('/project/node_modules/foo/index.ts', rules), 'ignore')
    assert.equal(classify('/project/.git/hooks/pre-commit', rules), 'ignore')
    assert.equal(classify('/project/.kovex/state.json', rules), 'ignore')
    assert.equal(classify('/project/dist/output.ts', rules), 'ignore')
  })

  test('the entry file itself restarts the child', () => {
    const entryRules = createDefaultRules({ root: PROJECT_ROOT, entryPath: ENTRY_PATH, isLoaded: EVERY_FILE_LOADED })
    assert.equal(classify('/project/entry.ts', entryRules), 'restart')
    assert.equal(classify('/project/routes.ts', entryRules), 'hot')
  })

  test('custom rules can override defaults', () => {
    const customRules = [
      { test: (p: string) => p.endsWith('.special'), action: 'hot' as const },
      ...createDefaultRules({ root: PROJECT_ROOT, entryPath: ENTRY_PATH, isLoaded: EVERY_FILE_LOADED })
    ]
    assert.equal(classify('/project/file.special', customRules), 'hot')
  })

  describe('files the app never loaded', () => {
    const unloadedRules = createDefaultRules({ root: PROJECT_ROOT, entryPath: ENTRY_PATH, isLoaded: NO_FILE_LOADED })

    test('a .json file that was never loaded is ignored', () => {
      assert.equal(classify('/project/state.json', unloadedRules), 'ignore')
    })

    test('a .js file that was never loaded is ignored', () => {
      assert.equal(classify('/project/out/server.js', unloadedRules), 'ignore')
    })

    test('a restart file is a restart whether loaded or not', () => {
      const [restartFile] = RESTART_FILES
      assert.ok(restartFile !== undefined)
      assert.equal(classify(join(sep, 'project', restartFile), unloadedRules), 'restart')
      assert.equal(classify(join(sep, 'project', restartFile), rules), 'restart')
    })

    test('only the loaded file is asked about', () => {
      const loaded = join(sep, 'project', 'src', 'routes.ts')
      const loadedRules = createDefaultRules({ root: PROJECT_ROOT, entryPath: ENTRY_PATH, isLoaded: (path) => path === loaded })
      assert.equal(classify(loaded, loadedRules), 'hot')
      assert.equal(classify(join(sep, 'project', 'src', 'other.ts'), loadedRules), 'ignore')
    })
  })

  test('a project under a directory named dist still hot reloads', () => {
    const underDist = createDefaultRules({ root: '/home/me/dist/app', entryPath: '/home/me/dist/app/src/app.ts', isLoaded: EVERY_FILE_LOADED })
    assert.equal(classify('/home/me/dist/app/src/routes.ts', underDist), 'hot')
    assert.equal(classify('/home/me/dist/app/dist/x.js', underDist), 'ignore')
  })

  test('.mts and .cts files are hot', () => {
    assert.equal(classify('/project/src/routes.mts', rules), 'hot')
    assert.equal(classify('/project/src/legacy.cts', rules), 'hot')
  })

  test('paths use the platform separator', () => {
    assert.equal(classify(join(sep, 'project', 'node_modules', 'pkg', 'index.ts'), rules), 'ignore')
    assert.equal(classify(join(sep, 'project', 'sub', 'tsconfig.app.json'), rules), 'restart')
  })
})
