// Package from physical dependency folders, even when the development node_modules is a junction.
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const {listCleanRuntimeSources, developmentFolders, developmentFile, localOverride} = require('./release-runtime-sources.cjs');
const root = path.resolve(__dirname, '..');
const pkg = require(path.join(root, 'package.json'));
if(pkg.version.includes('-private')&&process.env.XINGZHOU_PRIVATE_TRIAL!=='1')throw new Error('Private trial packaging requires XINGZHOU_PRIVATE_TRIAL=1');
if(!pkg.version.includes('-private')&&process.env.XINGZHOU_PRIVATE_TRIAL==='1')throw new Error('Public releases must not enable XINGZHOU_PRIVATE_TRIAL');
const releaseRoot = path.join(root, 'release');
let staging;
const output = path.join(root, 'release', pkg.version);
const installed = new Map();
function copyTree(source,destination,skip=new Set()) {
  fs.mkdirSync(destination,{recursive:true});
  for(const entry of fs.readdirSync(source,{withFileTypes:true})) {
    if(skip.has(entry.name) || (entry.isDirectory() && developmentFolders.has(entry.name))
      || developmentFile.test(entry.name) || localOverride.test(entry.name)) continue;
    const from=path.join(source,entry.name), to=path.join(destination,entry.name);
    if(entry.isDirectory()) copyTree(from,to,skip);
    else if(entry.isFile()) fs.copyFileSync(from,to);
    else throw new Error(`Unexpected symlink in staged files: ${from}`);
  }
}
function copyRuntimeSources(entries) {
  for(const relative of entries){
    const source=path.join(root,relative),destination=path.join(staging,relative);
    if(!fs.lstatSync(source).isFile())throw Error(`Invalid runtime source: ${relative}`);
    fs.mkdirSync(path.dirname(destination),{recursive:true});
    fs.copyFileSync(source,destination);
  }
}
function packageRoot(name, from) {
  const resolver = createRequire(path.join(from, 'package.json'));
  try { return path.dirname(resolver.resolve(`${name}/package.json`)); } catch {
    let dir = path.dirname(resolver.resolve(name));
    while (dir !== path.dirname(dir)) {
      const manifest = path.join(dir,'package.json');
      if (fs.existsSync(manifest) && JSON.parse(fs.readFileSync(manifest,'utf8')).name === name) return dir;
      dir = path.dirname(dir);
    }
    throw new Error(`Cannot locate runtime dependency: ${name}`);
  }
}
function copyDependency(name, from) {
  const source = fs.realpathSync(packageRoot(name,from));
  const manifest = JSON.parse(fs.readFileSync(path.join(source,'package.json'),'utf8'));
  if (installed.has(name)) {
    if (installed.get(name) !== manifest.version) throw new Error(`Conflicting runtime versions for ${name}`);
    return;
  }
  installed.set(name,manifest.version);
  const destination = path.join(staging,'node_modules',...name.split('/'));
  copyTree(source,destination,new Set(['node_modules','.git']));
  for (const dependency of Object.keys(manifest.dependencies || {})) copyDependency(dependency,source);
}
(async()=>{
  const runtimeSources = listCleanRuntimeSources(root, pkg.build.files);
  // Direct pack invocations must use the renderer built from the same inputs.
  const {build} = await import('vite');
  await build({root,configLoader:'runner'});
  fs.mkdirSync(releaseRoot,{recursive:true});
  staging = fs.mkdtempSync(path.join(releaseRoot, `staging-${pkg.version}-`));
  copyTree(path.join(root,'dist'),path.join(staging,'dist'));
  copyRuntimeSources(runtimeSources);
  const desktopDependencies=['mammoth','yjs','p-queue','jszip'];
  for(const name of desktopDependencies) {
    copyDependency(name,root);
    if(pkg.dependencies[name]!==installed.get(name)) throw Error(`Runtime dependency does not match the pinned version: ${name}`);
  }
  const runtime = process.env.XINGZHOU_ELECTRON_DIST || path.join(root,'qa/electron-runtime');
  const config = {...pkg.build, electronVersion:require('electron/package.json').version, directories:{output,buildResources:'build'}, npmRebuild:false};
  if (fs.existsSync(path.join(runtime,'electron.exe'))) config.electronDist = runtime;
  await require('./package-voice-ffmpeg.cjs').stageVoiceFfmpeg(staging);
  config.extraResources = [...(config.extraResources || []), {from:'voice-ffmpeg',to:'runtime/ffmpeg'}];
  const stagePkg = {...pkg, xingzhouPrivateTrial:process.env.XINGZHOU_PRIVATE_TRIAL==='1', scripts:{}, dependencies:Object.fromEntries(desktopDependencies.map(name=>[name,installed.get(name)])), devDependencies:{}, build:{...config,extraResources:undefined}};
  fs.writeFileSync(path.join(staging,'package.json'),JSON.stringify(stagePkg,null,2));
  fs.writeFileSync(path.join(staging,'runtime-dependencies.json'),JSON.stringify(Object.fromEntries(installed),null,2));
  console.log(`Staging ${installed.size} physical runtime packages in ${staging}`);
  await require('electron-builder').build({projectDir:staging,targets:require('electron-builder').Platform.WINDOWS.createTarget(['nsis'],require('electron-builder').Arch.x64),config});
  const exe = path.join(output,'win-unpacked',`${pkg.build.productName}.exe`);
  const installer = path.join(output, `Xingzhou-Film-Tencent-Setup-${pkg.version}.exe`);
  await require('./verify-installer.cjs').verifyInstaller(installer,pkg.version,Object.fromEntries(installed),{voiceRuntime:true});
  // Retain the installer. The expanded copy belongs to this successful run.
  if (path.dirname(fs.realpathSync(staging)) === fs.realpathSync(releaseRoot)) {
    fs.rmSync(staging, {recursive:true, force:true, maxRetries:3});
  }
  const expanded=path.dirname(exe);
  if (process.env.XINGZHOU_KEEP_VERIFIED_UNPACKED!=='1' && fs.realpathSync(expanded)===expanded
    && path.dirname(fs.realpathSync(output))===fs.realpathSync(releaseRoot)) {
    fs.rmSync(expanded,{recursive:true,force:true,maxRetries:3});
  }
  if(!pkg.version.includes('-private')) {
    console.log(JSON.stringify(require('./release-retention.cjs').pruneReleaseInstallers(releaseRoot)));
  }
  console.log(`VERIFIED_INSTALLER ${path.join(output,`Xingzhou-Film-Tencent-Setup-${pkg.version}.exe`)}`);
})().catch(error=>{console.error(error);process.exit(1);});
