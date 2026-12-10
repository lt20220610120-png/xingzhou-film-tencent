const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { pipeline } = require('node:stream/promises');

const build = 'ffmpeg-n9.1-16-gc287508b84-win64-lgpl-9.1';
const release = 'https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/tag/autobuild-2026-12-09-12-43';
const download = `${release.replace('/tag/', '/download/')}/${build}.zip`;
const archiveSha256 = 'f3b13075fe36650a7c82bce4ca5a2c7f96cb1932dc84f149a89ffe16bbd5f7b9';
const binarySha256 = 'c1ad3cc8faef2eb7da7397cb12c6e3e3c84d13461f894a135be62a586dd0d2d6';
const licenseSha256 = 'da7eabb7bafdf7d3ae5e9f223aa5bdc1eece45ac569dc21b3b037520b4464768';

async function verifyDigest(file, expected) {
  const hash = createHash('sha256');
  await pipeline(fs.createReadStream(file), hash);
  if (hash.digest('hex') !== expected) throw Error(`Unexpected SHA-256 for ${path.basename(file)}`);
}

async function verifyVoiceFfmpeg(directory) {
  await Promise.all([
    verifyDigest(path.join(directory, 'ffmpeg.exe'), binarySha256),
    verifyDigest(path.join(directory, 'LICENSE.txt'), licenseSha256),
    fs.promises.access(path.join(directory, 'SOURCE.txt')),
  ]);
}

async function stageVoiceFfmpeg(staging) {
  const supplied = process.env.XINGZHOU_VOICE_FFMPEG_ARCHIVE;
  const archive = supplied ? path.resolve(supplied) : path.join(staging, `${build}.zip`);
  if (!supplied) {
    execFileSync('curl.exe', ['--location', '--fail', '--silent', '--show-error', '--retry', '2',
      '--max-time', '240', '--output', archive, download], { windowsHide: true, timeout: 300000 });
  }
  await verifyDigest(archive, archiveSha256);
  const unpacked = path.join(staging, 'voice-ffmpeg-unpacked');
  const runtime = path.join(staging, 'voice-ffmpeg');
  await fs.promises.mkdir(unpacked);
  await fs.promises.mkdir(runtime);
  execFileSync('tar.exe', ['-xf', archive, '-C', unpacked, '--strip-components', '1',
    `${build}/bin/ffmpeg.exe`, `${build}/LICENSE.txt`], { windowsHide: true, timeout: 60000 });
  await fs.promises.rename(path.join(unpacked, 'bin', 'ffmpeg.exe'), path.join(runtime, 'ffmpeg.exe'));
  await fs.promises.rename(path.join(unpacked, 'LICENSE.txt'), path.join(runtime, 'LICENSE.txt'));
  await fs.promises.writeFile(path.join(runtime, 'SOURCE.txt'), [
    'FFmpeg is shipped as a separate program from the FFmpeg developers, under GNU LGPL v3.',
    `Build and release archive: ${release}`,
    'Corresponding FFmpeg revision: https://github.com/FFmpeg/FFmpeg/tree/c287508b84',
    'Build recipes and dependency source references: https://github.com/FFmpeg-Builds/FFmpeg-Builds/tree/autobuild-2026-12-09-12-43',
    'The full configuration used can be printed with ffmpeg.exe -buildconf.',
    '',
  ].join('\n'));
  await verifyVoiceFfmpeg(runtime);
  if (!supplied) await fs.promises.unlink(archive);
}

module.exports = { stageVoiceFfmpeg, verifyVoiceFfmpeg };
