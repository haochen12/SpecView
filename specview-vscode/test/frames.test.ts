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
