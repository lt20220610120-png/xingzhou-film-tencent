const {execFileSync} = require('node:child_process');

const runtimeFolders = ['electron','core','world-simulation','canvas-app','browser-extension','build','cloud-backend/shared'];
const rendererInputs = ['src','public','index.html','vite.config.js','package.json','package-lock.json'];
const developmentFolders = new Set(['node_modules','coverage','test','tests','__tests__','fixtures','__fixtures__','__pycache__','.cache','.nyc_output','.playwright-mcp','.claude','.codex','.cursor','.github']);
const developmentFile = /\.(?:test|spec|fixtures)\.(?:[cm]?js|jsx|tsx?|json)$|TestFixture\.[cm]?js$|\.(?:map|pdb|log)$/i;
const localOverride = /^(?:\.(?:env|git)|(?:local|private)[-.].*override)|\.local\.(?:js|cjs|mjs|json)$/i;
const excludedSources = new Set([
  'world-simulation/README.md','world-simulation/RESEARCH.md','canvas-app/UPSTREAM.md',
  'electron/cloud-config.cjs','electron/access-service.cjs','core/accessControl.cjs',
]);

function includedSource(relative) {
  const parts = relative.split('/');
  const name = parts.pop();
  return !parts.some(part => developmentFolders.has(part) || localOverride.test(part)) &&
    !developmentFile.test(name) && !localOverride.test(name) &&
    !['access-service.cjs','accessControl.cjs'].includes(name) &&
    !relative.startsWith('core/builtin-skills/') && !excludedSources.has(relative);
}

function listCleanRuntimeSources(root, buildFiles) {
  const cloudModules = buildFiles.filter(file => file.startsWith('cloud-backend/src/'));
  const runtimePaths = [...runtimeFolders, ...cloudModules];
  const inputs = [...runtimePaths, ...rendererInputs];
  const gitList = (...args) => execFileSync('git', args, {
    cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, windowsHide: true,
  }).split('\0').filter(Boolean);

  // Porcelain reports staged, unstaged, deleted and non-ignored untracked inputs.
  // Disable rename detection so both sides are checked independently.
  const changes = gitList('status','--porcelain=v1','-z','--no-renames','--untracked-files=all','--',...inputs)
    .map(entry => entry.slice(3)).filter(includedSource);
  // An ignored module can still be imported successfully in a developer's checkout.
  const ignoredModules = gitList('ls-files','--others','--ignored','--exclude-standard','-z','--',...inputs)
    .filter(file => /\.(?:[cm]?js|jsx|tsx?|json)$/i.test(file) && includedSource(file));
  if (changes.length || ignoredModules.length) {
    throw new Error('Commit required runtime sources before packaging:\n' +
      [...new Set([...changes, ...ignoredModules])].sort().join('\n'));
  }
  const tracked = gitList('ls-files','-z','--',...runtimePaths).filter(includedSource);
  for (const file of cloudModules) {
    if (!tracked.includes(file)) throw new Error(`Missing tracked runtime source: ${file}`);
  }
  return tracked;
}

module.exports = {listCleanRuntimeSources, developmentFolders, developmentFile, localOverride};
