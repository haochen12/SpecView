import type { Track, ChannelView } from './types';
import { settings } from './frames';

export const SPEC_H = 220;
export const SPEC_H_DIFF = 180;
export const CH_SPEC_H = 150;   // per-channel lane height for multichannel display
export const DB_RANGE = 90;

const COLORMAP: [number, number, number][] = [
  [0, 0, 0],
  [2, 2, 20],
  [5, 5, 50],
  [15, 10, 90],
  [35, 15, 130],
  [70, 20, 150],
  [110, 15, 140],
  [150, 10, 110],
  [185, 20, 60],
  [210, 50, 20],
  [230, 90, 5],
  [245, 140, 0],
  [255, 185, 0],
  [255, 220, 40],
  [255, 245, 140],
  [255, 255, 220],
];

export const CMAP_LUT = new Uint8Array(256 * 3);
for (let i = 0; i < 256; i++) {
  const t = i / 255;
  const p = t * (COLORMAP.length - 1);
  const idx = Math.min(Math.floor(p), COLORMAP.length - 2);
  const f = p - idx;
  const a = COLORMAP[idx], b = COLORMAP[idx + 1];
  CMAP_LUT[i * 3] = Math.round(a[0] + (b[0] - a[0]) * f);
  CMAP_LUT[i * 3 + 1] = Math.round(a[1] + (b[1] - a[1]) * f);
  CMAP_LUT[i * 3 + 2] = Math.round(a[2] + (b[2] - a[2]) * f);
}

export function fftFwd(re: Float64Array, im: Float64Array, N: number): void {
  for (let i = 1, j = 0; i < N; i++) {
    let b = N >> 1;
    for (; j & b; b >>= 1) j ^= b;
    j ^= b;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= N; len <<= 1) {
    const h = len >> 1;
    const ang = -2 * Math.PI / len;
    const wR = Math.cos(ang);
    const wI = Math.sin(ang);
    for (let i = 0; i < N; i += len) {
      let cR = 1, cI = 0;
      for (let j = 0; j < h; j++) {
        const a = i + j, bb = i + j + h;
        const tR = cR * re[bb] - cI * im[bb];
        const tI = cR * im[bb] + cI * re[bb];
        re[bb] = re[a] - tR;
        im[bb] = im[a] - tI;
        re[a] += tR;
        im[a] += tI;
        const nr = cR * wR - cI * wI;
        cI = cR * wI + cI * wR;
        cR = nr;
      }
    }
  }
}

function mixDown(buf: AudioBuffer): Float32Array {
  const out = new Float32Array(buf.getChannelData(0).length);
  const nC = buf.numberOfChannels;
  for (let c = 0; c < nC; c++) {
    const ch = buf.getChannelData(c);
    for (let i = 0; i < ch.length; i++) out[i] += ch[i];
  }
  const s = 1 / nC;
  for (let i = 0; i < out.length; i++) out[i] *= s;
  return out;
}

export function stftSizes(rate: number, windowMs: number, hopMs: number) {
  // Zero-pad for radix-2 FFT without changing the requested Hann window.
  const length = Math.max(3, Math.round(rate * windowMs / 1000));
  const hop = Math.max(1, Math.round(rate * hopMs / 1000));
  const fft = 2 ** Math.ceil(Math.log2(length));
  return { length, hop, fft };
}

// Both views use the same window, amplitude reference and color scale.
export function createColumn(rate: number, nyquist: number, length: number, fft: number, height: number) {
  const win = new Float32Array(length);
  for (let i = 0; i < length; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (length - 1));
  const maxBin = Math.min(fft / 2, Math.ceil(nyquist * fft / rate));
  const re = new Float64Array(fft), im = new Float64Array(fft);
  // A full-scale sine has magnitude sum(window)/2. Padding does not add gain.
  const reference = (length - 1) / 4;
  return (samples: Float32Array, center: number) => {
    const off = center - Math.floor(length / 2);
    for (let i = 0; i < length; i++) {
      const idx = off + i;
      re[i] = idx >= 0 && idx < samples.length ? samples[idx] * win[i] : 0;
    }
    re.fill(0, length);
    im.fill(0);
    fftFwd(re, im, fft);
    const column = new Uint8Array(height);
    const power = (bin: number) => re[bin] * re[bin] + im[bin] * im[bin];
    for (let y = 0; y < height; y++) {
      const bin = (1 - y / (height - 1)) * maxBin;
      const low = Math.floor(bin);
      const fraction = bin - low;
      let mag = Math.sqrt(power(low)) * (1 - fraction) +
        Math.sqrt(power(Math.min(maxBin, low + 1))) * fraction;
      // Preserve narrow peaks when many FFT bins map to a single screen row.
      const half = maxBin / (height - 1) / 2;
      for (let b = Math.max(0, Math.ceil(bin - half)); b <= Math.min(maxBin, bin + half); b++) {
        mag = Math.max(mag, Math.sqrt(power(b)));
      }
      const norm = 1 + 20 * Math.log10(mag / reference) / DB_RANGE;
      column[y] = Math.round(255 * Math.min(1, Math.max(0, norm)));
    }
    return column;
  };
}

interface Spectrum {
  length: number;
  hop: number;
  height: number;
  columns: Map<number, Uint8Array>;
  calculate: (samples: Float32Array, frame: number) => Uint8Array;
}

// Reuse columns by absolute STFT frame across zoom, pan and regrouping.
// Keep only one set of parameters per lane, and bound storage for long audio.
const spectra = new WeakMap<AudioBuffer, Map<number, Spectrum>>();

function spectrumFor(track: Track, channel: number, height: number): Spectrum {
  const { buffer, nyquist } = track;
  const { length, hop, fft } = stftSizes(buffer.sampleRate, settings.windowMs, settings.hopMs);
  let lanes = spectra.get(buffer);
  if (!lanes) { lanes = new Map(); spectra.set(buffer, lanes); }
  const cached = lanes.get(channel);
  if (cached && cached.length === length && cached.hop === hop && cached.height === height) return cached;

  const columnAt = createColumn(buffer.sampleRate, nyquist, length, fft, height);
  const calculate = (samples: Float32Array, frame: number) => columnAt(samples, frame * hop);
  const spectrum = { length, hop, height, columns: new Map<number, Uint8Array>(), calculate };
  lanes.set(channel, spectrum);
  return spectrum;
}

/** Mono samples for a single-view lane, or the samples of one channel. */
export function rawSamples(track: Track, chIndex: number): Float32Array {
  const buf = track.buffer;
  if (chIndex >= 0) return buf.getChannelData(chIndex);
  return buf.numberOfChannels === 1 ? buf.getChannelData(0) : mixDown(buf);
}

export function writeColumn(px: Uint8ClampedArray, width: number, x: number, column: Uint8Array) {
  for (let y = 0; y < column.length; y++) {
    const ci = column[y] * 3;
    const offset = 4 * (y * width + x);
    px[offset] = CMAP_LUT[ci];
    px[offset + 1] = CMAP_LUT[ci + 1];
    px[offset + 2] = CMAP_LUT[ci + 2];
    px[offset + 3] = 255;
  }
}

export function renderSpec(track: Track, chIndex = -1): void {
  const canvas = (chIndex >= 0 ? track.chViews[chIndex] : track).canvas;
  if (!track.buffer || !canvas || !canvas.width || canvas.height < 2) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { width, height } = canvas;
  const { columns, hop, calculate } = spectrumFor(track, chIndex, height);
  const limit = Math.max(2048, width * 2);
  const last = Math.floor((track.buffer.length - 1) / hop);
  const image = ctx.createImageData(width, height);
  const px = image.data;
  let samples: Float32Array | undefined;
  for (let x = 0; x < width; x++) {
    // Sample the nearest true STFT center, never change the hop for screen size.
    const time = track.viewStart + (x + 0.5) / width * (track.viewEnd - track.viewStart);
    const index = Math.min(last, Math.round(time * track.buffer.sampleRate / hop));
    let column = columns.get(index);
    if (!column) {
      samples ??= rawSamples(track, chIndex);
      column = calculate(samples, index);
      if (columns.size >= limit) columns.delete(columns.keys().next().value!);
      columns.set(index, column);
    }
    writeColumn(px, width, x, column);
  }
  ctx.putImageData(image, 0, 0);
}

/**
 * Draw the time-domain waveform for a lane. When chIndex >= 0 only that channel
 * is drawn; otherwise the mono mixdown envelope is used (current behavior).
 */
export function drawWaveform(track: Track, chIndex = -1): void {
  const lane = chIndex >= 0 ? track.chViews[chIndex] : track;
  if (!track.buffer) return;
  const canvas = lane.waveformCanvas;
  if (!canvas) return;

  // Sync canvas width with the spectrogram canvas of the same lane
  const refW = lane.canvas ? lane.canvas.width : 0;
  if (refW > 0 && canvas.width !== refW) {
    canvas.width = refW;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const W = canvas.width, H = canvas.height;
  if (W === 0 || H === 0) return;

  const raw = rawSamples(track, chIndex);
  const sr = track.buffer.sampleRate;
  const nS = raw.length;
  const startSample = Math.max(0, Math.floor(track.viewStart * sr));
  const endSample = Math.min(nS, Math.ceil(track.viewEnd * sr));
  const visibleSamples = endSample - startSample;
  if (visibleSamples <= 0) return;

  const samplesPerPixel = visibleSamples / W;
  const mid = H / 2;

  // Clear and draw background
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#1a1a1a';
  ctx.fillRect(0, 0, W, H);

  // Draw zero line
  ctx.strokeStyle = '#333';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, mid);
  ctx.lineTo(W, mid);
  ctx.stroke();

  // Draw waveform envelope (min/max per pixel column)
  ctx.strokeStyle = '#4a9eff';
  ctx.lineWidth = 1;
  ctx.beginPath();

  for (let x = 0; x < W; x++) {
    const sStart = Math.floor(startSample + x * samplesPerPixel);
    const sEnd = Math.min(nS, Math.ceil(startSample + (x + 1) * samplesPerPixel));

    let min = 1, max = -1;
    for (let s = sStart; s < sEnd; s++) {
      const v = raw[s];
      if (v < min) min = v;
      if (v > max) max = v;
    }

    // Map amplitude [-1, 1] to pixel Y
    const yMin = mid - max * mid;
    const yMax = mid - min * mid;
    ctx.moveTo(x, yMin);
    ctx.lineTo(x, yMax);
  }
  ctx.stroke();
}

/**
 * Compute waveform height for a given spec height.
 */
export function getWaveformHeight(specH: number): number {
  return Math.round(specH / 3);
}

/** Per-channel spec height — scaled down as channel count grows. */
export function channelSpecHeight(chCount: number): number {
  if (chCount <= 2) return SPEC_H;
  if (chCount <= 4) return CH_SPEC_H;
  return Math.max(80, Math.round(CH_SPEC_H * 4 / chCount));
}

export type { ChannelView };
