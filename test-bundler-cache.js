const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const cache = require('@actions/cache')
const exec = require('@actions/exec')
const { bundleInstall } = require('./bundler')

const scenarios = [
  { name: 'exact bundle hit', bundle: 'exact', expected: ['restore bundle', 'install'] },
  { name: 'cold install', expected: ['restore bundle', 'probe', 'restore index', 'install', 'save bundle', 'save index'] },
  { name: 'changed lockfile', bundle: 'partial', index: 'partial', expected: ['restore bundle', 'probe', 'restore index', 'install', 'clean', 'save bundle', 'save index'] },
  { name: 'exact index hit', index: 'exact', expected: ['restore bundle', 'probe', 'restore index', 'install', 'save bundle'] },
  { name: 'private source', source: 'https://gems.example', expected: ['restore bundle', 'install', 'save bundle'] },
  { name: 'Bundler returns no public index path', probe: '', expected: ['restore bundle', 'probe', 'install', 'save bundle'] },
  { name: 'index already on runner', existing: true, expected: ['restore bundle', 'probe', 'install', 'save bundle'] },
]

for (const scenario of scenarios) {
  test(scenario.name, async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'setup-ruby-cache-'))
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    const lockFile = path.join(dir, 'Gemfile.lock')
    fs.writeFileSync(lockFile, `GEM\n  remote: ${scenario.source || 'https://rubygems.org/'}\n  specs:\n    rake (13.0.0)\n`)
    const index = path.join(dir, 'compact_index', 'public')
    if (scenario.existing) fs.mkdirSync(index, { recursive: true })
    const events = []
    t.mock.method(exec, 'getExecOutput', async () => {
      events.push('probe')
      return { exitCode: 0, stdout: scenario.probe ?? index }
    })
    const entry = paths => {
      if (paths.length === 1 && paths[0] === 'vendor/bundle') return 'bundle'
      assert.deepEqual(paths, [index])
      return 'index'
    }
    t.mock.method(cache, 'restoreCache', async (paths, key, [prefix]) => {
      const kind = entry(paths)
      events.push('restore ' + kind)
      assert.ok(key.startsWith(prefix))
      if (scenario[kind] === 'exact') return key
      if (scenario[kind] === 'partial') return prefix + 'old'
    })
    t.mock.method(exec, 'exec', async (_command, args) => {
      if (args[0] === 'clean') events.push('clean')
      if (args[0] === 'install') {
        events.push('install')
        fs.mkdirSync(index, { recursive: true })
        fs.writeFileSync(path.join(index, 'versions'), '---\n')
      }
    })
    t.mock.method(cache, 'saveCache', async paths => events.push('save ' + entry(paths)))

    await bundleInstall('Gemfile', lockFile, os.platform(), 'ruby', '3.4.0', '2', '0')
    assert.deepEqual(events, scenario.expected)
  })
}
