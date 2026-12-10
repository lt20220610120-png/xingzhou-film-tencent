const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const { validateProjectVoiceAudio } = require('./project-voice-audio.cjs');

async function fixtureDirectory(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'xz-project-voice-test-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}

function fixture(ffmpeg, file, ...outputs) {
  execFileSync(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-f', 'lavfi', '-i', 'sine=duration=0.25',
    ...outputs, file,
  ], { windowsHide: true });
  return file;
}

const resources = process.env.XINGZHOU_VOICE_TEST_RESOURCES;
const ffmpeg = resources ? path.join(resources, 'runtime', 'ffmpeg', 'ffmpeg.exe') : 'ffmpeg';
const validateFixture = file => validateProjectVoiceAudio(file, { resources });
const unavailable = spawnSync(ffmpeg, ['-version'], { windowsHide: true }).status !== 0;
const skip = unavailable ? 'FFmpeg is unavailable for integration fixtures' : false;

test('voice samples are rejected on file size before the validator requires any decoder', async t => {
  const directory = await fixtureDirectory(t);
  const empty = path.join(directory, 'empty.mp3');
  await fs.writeFile(empty, '');
  await assert.rejects(validateProjectVoiceAudio(empty, { resources: directory }), /为空/);

  const large = path.join(directory, 'large.mp3');
  await fs.writeFile(large, '');
  await fs.truncate(large, 64 * 1024 * 1024 + 1);
  await assert.rejects(validateProjectVoiceAudio(large, { resources: directory }), /超过/);
});

test('valid short samples keep their accepted format and audio MIME type', { skip }, async t => {
  const directory = await fixtureDirectory(t);
  const formats = {
    '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac',
    '.ogg': 'audio/ogg', '.mp4': 'audio/mp4', '.flac': 'audio/flac',
  };
  for (const [extension, mime] of Object.entries(formats)) {
    const file = fixture(ffmpeg, path.join(directory, 'short' + extension));
    assert.deepEqual(await validateFixture(file), { size: (await fs.stat(file)).size, extension, mime });
  }
});

test('the actual audio format must agree with the file suffix', { skip }, async t => {
  const directory = await fixtureDirectory(t);
  const file = fixture(ffmpeg, path.join(directory, 'disguised.mp3'), '-f', 'wav');
  await assert.rejects(validateFixture(file), /格式/);

  const quicktime = fixture(ffmpeg, path.join(directory, 'quicktime.mp4'), '-f', 'mov');
  await assert.rejects(validateFixture(quicktime), /格式/);
});

test('MP4 samples with a video track are rejected even when renamed M4A', { skip }, async t => {
  const directory = await fixtureDirectory(t);
  const file = fixture(ffmpeg, path.join(directory, 'video.mp4'), '-f', 'lavfi', '-i', 'color=black:s=32x32:d=0.25', '-c:v', 'mpeg4');
  await assert.rejects(validateFixture(file), /视频/);
  const renamed = path.join(directory, 'video.m4a');
  await fs.rename(file, renamed);
  await assert.rejects(validateFixture(renamed), /视频/);
});

test('static album artwork is compatible with an audio-only M4A sample', { skip }, async t => {
  const directory = await fixtureDirectory(t);
  const file = fixture(ffmpeg, path.join(directory, '附有封面的样音.M4A'), '-f', 'lavfi', '-i', 'color=red:s=32x32:d=0.25',
    '-c:v', 'mjpeg', '-frames:v', '1', '-disposition:v:0', 'attached_pic');
  assert.deepEqual(await validateFixture(file), { size: (await fs.stat(file)).size, extension: '.m4a', mime: 'audio/mp4' });
});

test('a container header or truncated samples do not constitute playable audio', { skip }, async t => {
  const directory = await fixtureDirectory(t);
  const file = fixture(ffmpeg, path.join(directory, 'truncated.wav'), '-bitexact');
  await fs.truncate(file, (await fs.stat(file)).size - 11);
  await assert.rejects(validateFixture(file), /音轨|损坏/);

  const emptyTrack = fixture(ffmpeg, path.join(directory, 'header-only.wav'), '-bitexact', '-t', '0');
  await assert.rejects(validateFixture(emptyTrack), /音轨|损坏/);
});
