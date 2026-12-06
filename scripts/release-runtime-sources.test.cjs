const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const asar = require('@electron/asar');
const {listCleanRuntimeSources} = require('./release-runtime-sources.cjs');
const {verifyArchiveModuleGraph} = require('./verify-asar-module-graph.cjs');

function temporaryRoot(t) {
  const parent = fs.realpathSync(os.tmpdir());
  const root = fs.mkdtempSync(path.join(parent, 'xz-release-inputs-'));
  t.after(() => {
    assert.equal(path.dirname(fs.realpathSync(root)), parent);
    fs.rmSync(root, {recursive: true, force: true, maxRetries: 4});
  });
  return root;
}

function write(root, name, content) {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, content);
}

test('packaging rejects untracked, ignored, modified, staged or deleted production inputs', t => {
  const root = temporaryRoot(t);
  const git = (...args) => execFileSync('git', args, {cwd: root, windowsHide: true, stdio: 'pipe'});
  git('init', '--quiet');
  write(root, 'electron/main.cjs', "import('../core/model.js')");
  write(root, 'core/model.js', 'export const model = 1;');
  write(root, '.gitignore', 'core/ignored.js\n.env\n');
  git('add', '.');
  git('-c', 'user.email=test@example.invalid', '-c', 'user.name=Test', '-c', 'commit.gpgsign=false',
    'commit', '--quiet', '-m', 'initial');
  const list = () => listCleanRuntimeSources(root, []);
  for (const filename of ['core/model.test.js','core/modelTestFixture.js','core/fixtures/example.js',
    'core/builtin-skills/main.js','electron/.env','electron/cloud-config.cjs','electron/client.local.cjs']) {
    write(root, filename, 'excluded');
  }
  assert.deepEqual(list(), ['core/model.js','electron/main.cjs']);
  for (const file of ['core/newModule.js','core/ignored.js','src/NewPage.jsx']) {
    write(root, file, '');
    assert.throws(list, error => error.message.includes(file));
    fs.unlinkSync(path.join(root, file));
  }
  write(root, 'core/model.js', 'export const model = 2;');
  assert.throws(list, /core\/model\.js/);
  git('add', 'core/model.js');
  assert.throws(list, /core\/model\.js/);
  git('restore', '--staged', '--worktree', 'core/model.js');
  fs.unlinkSync(path.join(root, 'core/model.js'));
  assert.throws(list, /core\/model\.js/);
  git('restore', 'core/model.js');
  assert.throws(() => listCleanRuntimeSources(root, ['cloud-backend/src/untracked.cjs']), /Missing tracked runtime source/);
});

test('ASAR graph follows require, ESM imports, re-exports and lazy imports with module-specific resolution', async t => {
  const root = temporaryRoot(t);
  const stage = path.join(root, 'stage');
  write(stage, 'package.json', JSON.stringify({main: 'electron/main.cjs', type: 'module'}));
  write(stage, 'electron/main.cjs', [
    "require('../core/helper');",
    "module.require('../core/directory');",
    "require.resolve('../core/helper');",
    "require(path.join(__dirname, '../core/helper'));",
    "import(\x60../core/lazy.mjs\x60);",
    "import(pathToFileURL(path.join(__dirname,'../core/url.mjs')).href);",
    "// require('./nonexistent-comment.cjs')",
    "const ignored = \"import('./nonexistent-string.mjs')\";",
  ].join('\n'));
  write(stage, 'core/helper.js', '');
  write(stage, 'core/directory/package.json', '{"main":"nested"}');
  write(stage, 'core/directory/nested/index.json', '{}');
  write(stage, 'core/url.mjs', '');
  write(stage, 'core/lazy.mjs', [
    "import './direct.mjs';",
    "export { data } from './data.mjs';",
    "export * from './exports.mjs';",
    "import(new URL('./url.mjs', import.meta.url));",
  ].join('\n'));
  write(stage, 'core/direct.mjs', '');
  write(stage, 'core/data.mjs', 'export const data = 1;');
  write(stage, 'core/exports.mjs', "export * from './lazy.mjs';");
  const archive = path.join(root, 'complete.asar');
  await asar.createPackage(stage, archive);
  assert.deepEqual(verifyArchiveModuleGraph(archive), {modules: 7, relativeImports: 11});

  write(stage, 'electron/main.cjs', [
    "require('./missing-cjs');",
    "import('./missing-lazy.mjs');",
    "import('../core/helper');",
  ].join('\n'));
  fs.unlinkSync(path.join(stage, 'core/data.mjs'));
  const incomplete = path.join(root, 'incomplete.asar');
  await asar.createPackage(stage, incomplete);
  // Even files present in the package's staging directory must not satisfy the final artifact check.
  write(stage, 'electron/missing-cjs.js', '');
  write(stage, 'electron/missing-lazy.mjs', '');
  write(stage, 'core/data.mjs', '');
  assert.throws(() => verifyArchiveModuleGraph(incomplete), error => [
    'electron/main.cjs -> ./missing-cjs',
    'electron/main.cjs -> ./missing-lazy.mjs',
    'electron/main.cjs -> ../core/helper',
    'core/lazy.mjs -> ./data.mjs',
  ].every(message => error.message.includes(message)));
});

test('new computed desktop module paths require an explicit resolution strategy', async t => {
  const root = temporaryRoot(t);
  const stage = path.join(root, 'stage');
  write(stage, 'package.json', '{"main":"electron/main.cjs"}');
  const expressions = [
    "require(path.join(__dirname, name))",
    "import('./' + name)",
    "import(entry.href)",
    "import(new URL('./local.mjs', session.entry))",
  ];
  for (const [index, expression] of expressions.entries()) {
    write(stage, 'electron/main.cjs', expression);
    const archive = path.join(root, `computed-${index}.asar`);
    await asar.createPackage(stage, archive);
    assert.throws(() => verifyArchiveModuleGraph(archive), /Cannot statically verify.*electron\/main\.cjs:1/);
  }
});
