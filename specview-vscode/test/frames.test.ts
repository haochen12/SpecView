import { analyzeFrame, hoverWindow, popupPosition } from '../src/webview/frameSpectrum';
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaults, validSettings } from '../src/frameSettings';
import { currentFrame, frameAt, frameRange, settings, snapRange } from '../src/webview/frames';
import { stftSizes, renderSpec } from '../src/webview/spectrogram';
import type { Track } from '../src/webview/types';

test('zero-based frame indexing and partial end frames', () => {
  assert.equal(defaults.frameMs, 40);
  assert.equal(frameAt(0, 1, 40), 0);
  assert.equal(frameAt(0.04, 1, 40), 1);
  assert.equal(frameAt(1, 1, 40), 24);
  assert.equal(frameAt(3.96, 4, 60), 66);
  assert.deepEqual(frameRange(66, 4, 60), { start: 3.96, end: 4 });
  assert.deepEqual(frameRange(0, 0.008, 40), { start: 0, end: 0.008 });
});

test('snap covers the drag without adding a frame at an exact boundary', () => {
  assert.deepEqual(snapRange(0.065, 0.121, 1, 40), { start: 0.04, end: 0.16 });
  assert.deepEqual(snapRange(0.04, 0.12, 1, 40), { start: 0.04, end: 0.12 });
  assert.deepEqual(snapRange(0.1, 0.1001, 1, 12.5), { start: 0.1, end: 0.1125 });
  assert.deepEqual(snapRange(0.97, 1, 1, 60), { start: 0.96, end: 1 });
  const t = { selection: { start: 0.04, end: 0.08 }, duration: 1 } as Track;
  assert.equal(currentFrame(t, 0.08), 1);
});

test('settings reject invalid timing, allowing independent window and hop', () => {
  assert.ok(validSettings(defaults));
  assert.ok(validSettings({ ...defaults, windowMs: 24, hopMs: 12.5 }));
  for (const invalid of [{ frameMs: 0 }, { windowMs: Infinity }, { hopMs: -1 }, { snap: 1 }]) {
    assert.equal(validSettings({ ...defaults, ...invalid }), false);
  }
  assert.deepEqual(stftSizes(16000, 40, 10), { length: 640, hop: 160, fft: 1024 });
  assert.deepEqual(stftSizes(44100, 40, 10), { length: 1764, hop: 441, fft: 2048 });
});

test('changing the grid preserves spectra, changing the hop or window recalculates them', () => {
  const raw = new Float32Array(16000);
  raw[8030] = 1;
  let reads = 0;
  let pixels = new Uint8ClampedArray();
  const canvas = {
    width: 100, height: 24,
    getContext: () => ({
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: (img: ImageData) => { pixels = img.data; },
    }),
  };
  const t = {
    buffer: { sampleRate: 16000, length: raw.length, numberOfChannels: 1,
      getChannelData: () => { reads++; return raw; } },
    canvas, nyquist: 8000, viewStart: 0, viewEnd: 1,
  } as unknown as Track;
  try {
    renderSpec(t);
    const original = pixels;
    assert.ok(original.some((v, i) => i % 4 !== 3 && v > 0));
    settings.frameMs = 60;
    renderSpec(t);
    assert.equal(reads, 1);
    assert.deepEqual(pixels, original);
    settings.hopMs = 20;
    renderSpec(t);
    assert.equal(reads, 2);
    assert.notDeepEqual(pixels, original);
    settings.windowMs = 25;
    renderSpec(t);
    assert.equal(reads, 3);
  } finally {
    Object.assign(settings, defaults);
  }
});

test('a 40 ms spectrogram shows a frequency change within the same frame', () => {
  const rate = 16000;
  const pcm = Float32Array.from({ length: 640 }, (_, i) =>
    0.5 * Math.sin(2 * Math.PI * (i < 320 ? 1000 : 3000) * i / rate));
  const data = analyzeFrame(pcm, rate, 0, .04)!;
  assert.equal(data.durationMs, 40);
  assert.equal(data.windowMs, 8);
  assert.equal(data.hopMs, .5);
  assert.equal(data.columns.length, 80);
  const at = (ms: number, hz: number) =>
    data.columns[Math.floor(ms / data.hopMs)][Math.round((1 - hz / data.maxHz) * (data.height - 1))];
  assert.ok(at(10, 1000) > 225 && at(10, 3000) < 20);
  assert.ok(at(30, 3000) > 225 && at(30, 1000) < 20);
});

test('no adjacent audio leaks into the padded edges of a silent frame', () => {
  const pcm = new Float32Array(1920).fill(1);
  pcm.fill(0, 640, 1280);
  const silent = analyzeFrame(pcm, 16000, .04, .08)!;
  assert.ok(silent.columns.every(col => col.every(v => v === 0)));
});

test('short and partial frames use their actual duration and respect source bandwidth', () => {
  const pcm = new Float32Array(641);
  pcm[640] = .5;
  const last = analyzeFrame(pcm, 16000, .04, pcm.length / 16000, 4000)!;
  assert.equal(last.maxHz, 4000);
  assert.ok(Math.abs(last.durationMs - .0625) < 1e-6);
  assert.equal(last.columns.length, 1);
  assert.ok(last.columns[0].some(v => v > 0));
  assert.equal(analyzeFrame(pcm, 16000, .00001, .00002), null);
});

test('hover preview flips at viewport edges and stays inside a narrow editor', () => {
  assert.deepEqual(popupPosition(10, 20, 380, 230, 900, 700), { left: 26, top: 36 });
  assert.deepEqual(popupPosition(885, 640, 380, 230, 900, 700), { left: 489, top: 394 });
  for (const x of [0, 100, 280]) {
    for (const y of [0, 210, 420]) {
      const { left, top } = popupPosition(x, y, 268, 230, 280, 420);
      assert.equal(left, 6);
      assert.ok(top >= 6 && top + 230 <= 414);
    }
  }
});

test('hover uses Window even at index zero and leaves the playback frame unchanged', () => {
  const saved = { ...settings };
  try {
    Object.assign(settings, defaults);
    const pcm = new Float32Array(1600);
    pcm.fill(1, 320, 640);
    for (const windowMs of [40, 20, 80]) {
      settings.windowMs = windowMs;
      const { start, end } = hoverWindow(.01, .1);
      assert.equal(start, 0);
      assert.equal(end, windowMs / 1000);
      const data = analyzeFrame(pcm, 16000, start, end)!;
      assert.equal(data.durationMs, windowMs);
      assert.equal(data.columns.some(col => col.some(v => v > 0)), windowMs > 20);
    }
    settings.windowMs = 12.5;
    settings.hopMs = 5;
    assert.deepEqual(hoverWindow(.025, .1), { start: .025, end: .0375, label: 'Window 2' });
    assert.deepEqual(hoverWindow(.099, .099), { start: .0875, end: .099, label: 'Window 7' });
    assert.equal(currentFrame({ duration: .1 } as Track, .025), 0);
    assert.equal(settings.frameMs, 40);
  } finally {
    Object.assign(settings, saved);
  }
});
