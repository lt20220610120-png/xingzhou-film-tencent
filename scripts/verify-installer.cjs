const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {verify} = require('./verify-packaged-runtime.cjs');

function extractInstaller(installer, destination, files = []) {
  const installed = path.join(process.env.ProgramFiles || '', '7-Zip', '7z.exe');
  const tool = process.env.XINGZHOU_7ZIP || (fs.existsSync(installed) ? installed : '7z');
  const extract = args => execFileSync(tool, args, {windowsHide:true, timeout:120000, stdio:'pipe'});
  extract(['e', '-y', '-o' + destination, installer, '$PLUGINSDIR/app-64.7z']);
  extract(['x', '-y', '-o' + destination, path.join(destination, 'app-64.7z'), ...files]);
}

async function verifyInstaller(installer, version, dependencies) {
  const temp = fs.realpathSync(os.tmpdir());
  const directory = fs.mkdtempSync(path.join(temp, 'xz-verify-installer-'));
  try {
    extractInstaller(path.resolve(installer), directory);
    const exe = path.join(directory, 'Xingzhou Film Tencent Edition.exe');
    await verify(exe, version, dependencies);
  } finally {
    if (path.dirname(fs.realpathSync(directory)) === temp) {
      await fs.promises.rm(directory, {recursive:true, force:true, maxRetries:8, retryDelay:250});
    }
  }
}

module.exports = {extractInstaller, verifyInstaller};
if (require.main === module) {
  verifyInstaller(process.argv[2], process.argv[3]).catch(error => {console.error(error); process.exitCode = 1;});
}
