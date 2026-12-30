import { analyzeFrame } from '../src/webview/frameSpectrum';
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

test('frame FFT isolates adjacent tones and measures peak amplitude in dBFS', () => {
  const rate = 16000;
  const pcm = Float32Array.from({ length: 1280 }, (_, i) =>
    (i < 640 ? 0.5 : 0.25) * Math.sin(2 * Math.PI * (i < 640 ? 1000 : 2000) * i / rate));
  const a = analyzeFrame(pcm, rate, 0, 0.04)!;
  const b = analyzeFrame(pcm, rate, 0.04, 0.08)!;
  assert.equal(a.peak * a.binHz, 1000);
  assert.equal(b.peak * b.binHz, 2000);
  assert.ok(Math.abs(a.db[a.peak] + 6.0206) < 0.01);
  assert.ok(Math.abs(b.db[b.peak] + 12.0412) < 0.01);
  assert.ok(a.db[b.peak] < -90 && b.db[a.peak] < -90);
});

test('spectrum handles silence, sub-sample frames and the final sample', () => {
  const pcm = new Float32Array(641);
  pcm[640] = 0.5;
  const silent = analyzeFrame(pcm, 16000, 0, 0.04)!;
  assert.equal(silent.peak, -1);
  assert.ok(silent.db.every(db => db === -Infinity));
  const last = analyzeFrame(pcm, 16000, 0.04, pcm.length / 16000)!;
  assert.ok(Math.abs(last.db[0] + 6.0206) < 0.01);
  assert.equal(analyzeFrame(pcm, 16000, 0.00001, 0.00002), null);
});
