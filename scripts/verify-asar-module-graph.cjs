const path = require('node:path');
const asar = require('@electron/asar');
const { parseAst } = require('rolldown/parseAst');

const jsModule = /\.(?:cjs|mjs|js)$/i;
const relativeModule = /^(?:\.{1,2})(?:\/|$)/;

function literal(node) {
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node?.type === 'TemplateLiteral' && !node.expressions.length) return node.quasis[0].value.cooked;
}

function isMethod(node, method) {
  return node?.type === 'MemberExpression' &&
    (node.computed ? literal(node.property) : node.property.name) === method;
}

function dirnamePath(node) {
  if (node?.type !== 'CallExpression' || !isMethod(node.callee, 'join') ||
      node.callee.object.name !== 'path' || node.arguments[0]?.name !== '__dirname') return;
  const parts = node.arguments.slice(1).map(literal);
  if (parts.length && parts.every(part => typeof part === 'string')) return './' + path.posix.join(...parts);
}

function importPath(node) {
  const direct = literal(node);
  if (direct !== undefined) return direct;
  // The desktop smoke harness loads ESM through file URLs constructed from __dirname.
  if (isMethod(node, 'href')) node = node.object;
  if (node?.type === 'NewExpression' && node.callee.name === 'URL') {
    const [target, base] = node.arguments;
    if (isMethod(base, 'url') && base.object.type === 'MetaProperty' &&
        base.object.meta.name === 'import' && base.object.property.name === 'meta') return literal(target);
  }
  if (node?.type === 'CallExpression' && node.callee.name === 'pathToFileURL') {
    return dirnamePath(node.arguments[0]);
  }
}

function isExternalOpenFilmImport(filename, node) {
  // These three paths are provided by the separately installed OpenFilm Studio.
  if (filename === 'electron/editing-openfilm.cjs' && isMethod(node, 'href')) {
    const call = node.object;
    const parser = call.arguments?.[0];
    return call.type === 'CallExpression' && call.callee.name === 'pathToFileURL' &&
      call.arguments.length === 1 && isMethod(parser, 'parser') && parser.object.name === 'installation';
  }
  if (filename !== 'electron/editing-studio-worker.cjs') return false;
  if (isMethod(node, 'href') && node.object.name === 'entry') return true;
  if (node.type !== 'NewExpression' || node.callee.name !== 'URL' || node.arguments.length !== 2) return false;
  const [target, base] = node.arguments;
  return literal(target) === '../../src/host.mjs' && isMethod(base, 'entry') && base.object.name === 'session';
}

function relativeImports(source, filename) {
  const stack = [parseAst(source, undefined, filename)];
  const imports = [];
  while (stack.length) {
    const node = stack.pop();
    let target;
    let commonjs = false;
    let runtimeExpression;
    switch (node.type) {
      case 'ImportDeclaration':
      case 'ExportAllDeclaration':
      case 'ExportNamedDeclaration':
        target = literal(node.source);
        break;
      case 'ImportExpression':
        runtimeExpression = node.source;
        target = importPath(node.source);
        break;
      case 'CallExpression': {
        const callee = node.callee;
        commonjs = callee.name === 'require' ||
          (isMethod(callee, 'resolve') && callee.object.name === 'require') ||
          (isMethod(callee, 'require') && callee.object.name === 'module');
        if (commonjs) {
          runtimeExpression = node.arguments[0];
          target = literal(runtimeExpression) ?? dirnamePath(runtimeExpression);
        }
        break;
      }
    }
    if (runtimeExpression && target === undefined && /^(?:core|electron|world-simulation|cloud-backend)\//.test(filename) &&
        (commonjs || !isExternalOpenFilmImport(filename, runtimeExpression))) {
      const line = source.slice(0, node.start).split('\n').length;
      throw new Error(`Cannot statically verify module path in app.asar: ${filename}:${line}`);
    }
    if (typeof target === 'string') {
      target = target.replaceAll('\\', '/');
      if (relativeModule.test(target)) imports.push({target, commonjs});
    }
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) {
        for (const item of child) if (item?.type) stack.push(item);
      } else if (child?.type) stack.push(child);
    }
  }
  return imports;
}

function verifyArchiveModuleGraph(archive) {
  const files = new Set();
  for (const entry of asar.listPackage(archive)) {
    const name = entry.replaceAll('\\', '/').replace(/^\//, '');
    if (!asar.statFile(archive, path.normalize(name)).files) files.add(name);
  }
  const read = name => asar.extractFile(archive, path.normalize(name)).toString('utf8');
  function cjsFile(name) {
    return [name, name + '.js', name + '.json', name + '.node'].find(file => files.has(file));
  }
  function resolve(from, target, commonjs) {
    if (!commonjs) target = decodeURIComponent(target.split(/[?#]/, 1)[0]);
    const name = path.posix.join(path.posix.dirname(from), target);
    if (!commonjs) return files.has(name) && name;
    const direct = cjsFile(name);
    if (direct) return direct;
    const manifest = path.posix.join(name, 'package.json');
    if (files.has(manifest)) {
      const {main} = JSON.parse(read(manifest));
      if (typeof main === 'string' && main) {
        const entry = path.posix.join(name, main);
        const found = cjsFile(entry) || cjsFile(path.posix.join(entry, 'index'));
        if (found) return found;
      }
    }
    return cjsFile(path.posix.join(name, 'index'));
  }
  const modules = new Set([...files].filter(name => jsModule.test(name) && !name.startsWith('node_modules/')));
  const missing = new Set();
  const main = JSON.parse(read('package.json')).main;
  if (typeof main !== 'string' || !resolve('package.json', main, true)) {
    missing.add(`package.json -> ${main || '(missing main)'}`);
  }
  let edges = 0;
  for (const name of modules) {
    for (const {target, commonjs} of relativeImports(read(name), name)) {
      edges++;
      const resolved = resolve(name, target, commonjs);
      if (!resolved) missing.add(`${name} -> ${target}`);
      else if (jsModule.test(resolved)) modules.add(resolved);
    }
  }
  if (missing.size) throw new Error('Missing relative modules in app.asar:\n' + [...missing].sort().join('\n'));
  return {modules: modules.size, relativeImports: edges};
}

module.exports = {verifyArchiveModuleGraph};
if (require.main === module) console.log(verifyArchiveModuleGraph(path.resolve(process.argv[2])));
