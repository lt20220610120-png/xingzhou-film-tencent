const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { promisify } = require('node:util');
const { ffmpegOf } = require('./editing-caption.cjs');

const run = promisify(execFile);
const PROJECT_VOICE_MAX_BYTES = 64 * 1024 * 1024;
const isoMedia = { demuxer: 'mov', mime: 'audio/mp4' };
const formats = new Map(Object.entries({
  '.mp3': { demuxer: 'mp3', mime: 'audio/mpeg' },
  '.wav': { demuxer: 'wav', mime: 'audio/wav' },
  '.m4a': isoMedia,
  '.aac': { demuxer: 'aac', mime: 'audio/aac' },
  '.ogg': { demuxer: 'ogg', mime: 'audio/ogg' },
  '.mp4': isoMedia,
  '.flac': { demuxer: 'flac', mime: 'audio/flac' },
}));

async function hasMp4Brand(file, size) {
  const handle = await fs.open(file, 'r');
  const header = Buffer.alloc(24);
  let offset = 0;
  try {
    while (offset + 16 <= size && offset < 64 * 1024) {
      const { bytesRead } = await handle.read(header, 0, header.length, offset);
      if (bytesRead < 16) return false;
      const length32 = header.readUInt32BE(0);
      const boxType = header.toString('ascii', 4, 8);
      const extended = length32 === 1;
      const boxHeaderSize = extended ? 16 : 8;
      if (extended && bytesRead < 24) return false;
      const length = extended ? Number(header.readBigUInt64BE(8)) : length32;
      if (length < boxHeaderSize || length > size - offset) return false;
      if (boxType === 'ftyp') {
        const brand = header.toString('latin1', boxHeaderSize, boxHeaderSize + 4);
        return length >= boxHeaderSize + 8 && /^(?:iso[0-9am]|mp4[12]|M4[AB] |dash|cmf[acs]|f4[ab] |avc1|MSNV|mp[27]1)$/.test(brand);
      }
      if (!['free', 'skip', 'wide'].includes(boxType)) return false;
      offset += length;
    }
    return false;
  } finally { await handle.close(); }
}

async function validateProjectVoiceAudio(filePath, { resources, signal } = {}) {
  signal?.throwIfAborted();
  if (typeof filePath !== 'string' || !filePath.trim()) throw Error('找不到音色文件');
  const file = path.resolve(filePath);
  const extension = path.extname(file).toLowerCase();
  const format = formats.get(extension);
  if (!format) throw Error('不支持此音色文件格式');

  const stat = await fs.stat(file).catch(() => null);
  if (!stat?.isFile()) throw Error('找不到音色文件');
  if (stat.size === 0) throw Error('音色文件为空');
  if (stat.size > PROJECT_VOICE_MAX_BYTES) throw Error('音色文件超过 64 MiB');

  const ffmpeg = ffmpegOf({ resources });
  const options = { encoding: 'utf8', windowsHide: true, maxBuffer: 1024 * 1024, timeout: 30000, signal };
  const input = [
    '-hide_banner', '-nostdin', '-loglevel', 'error', '-xerror', '-err_detect', 'explode',
    '-protocol_whitelist', 'file,pipe', '-format_whitelist', format.demuxer, '-i', file,
  ];
  const badAudio = () => Error('音色的文件格式或音轨损坏，无法播放');
  if (format === isoMedia && !await hasMp4Brand(file, stat.size)) throw badAudio();
  if (format === isoMedia || format.demuxer === 'ogg') {
    let hasVideo = true;
    try {
      await run(ffmpeg, [...input, '-map', '0:V', '-c', 'copy', '-t', '0', '-f', 'null', '-'], options);
    } catch (error) {
      signal?.throwIfAborted();
      if (error.code === 'ENOENT') throw Error('音色校验组件缺失，请重新安装软件');
      const message = error.stderr || '';
      if (!/^Stream map .* matches no streams\./m.test(message) ||
          !/^Failed to set value '0:V' for option 'map':/m.test(message)) throw badAudio();
      hasVideo = false;
    }
    if (hasVideo) throw Error('音色文件含有视频画面，请选择纯音频');
  }

  let progress;
  try {
    ({ stdout: progress } = await run(ffmpeg, [
      ...input, '-map', '0:a:0', '-af', 'asetpts=N/SR/TB', '-nostats',
      '-progress', 'pipe:1', '-f', 'null', '-',
    ], options));
  } catch (error) {
    signal?.throwIfAborted();
    if (error.code === 'ENOENT') throw Error('音色校验组件缺失，请重新安装软件');
    throw badAudio();
  }
  if (!/^out_time_us=[1-9]\d*\r?$/m.test(progress)) throw badAudio();
  const after = await fs.stat(file).catch(() => null);
  if (!after || after.ino !== stat.ino || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs) {
    throw Error('音色文件在校验时发生变更，请重试');
  }
  return { size: stat.size, extension, mime: format.mime };
}

module.exports = { PROJECT_VOICE_MAX_BYTES, validateProjectVoiceAudio };
