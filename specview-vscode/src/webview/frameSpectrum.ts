import { frameRange, settings } from './frames';
import { fftFwd } from './spectrogram';
import type { Track } from './types';

interface Spectrum {
  db: Float32Array;
  binHz: number;
  peak: number;
}

// Only samples inside [start, end) contribute. The FFT uses the preview length,
// not the independently configured window/hop of the scrolling spectrogram.
export function analyzeFrame(samples: Float32Array, rate: number, start: number, end: number): Spectrum | null {
  const first = Math.max(0, Math.ceil(start * rate - 1e-7));
  const count = Math.min(samples.length, Math.ceil(end * rate - 1e-7)) - first;
  // Frame length is user-defined and can cover a whole recording. Bound FFT memory.
  if (count < 1 || count > 1048576) return null;
  const size = Math.min(1048576, 4 * 2 ** Math.ceil(Math.log2(count)));
  const re = new Float64Array(size), im = new Float64Array(size);
  let gain = 0;
  for (let i = 0; i < count; i++) {
    const w = count < 4 ? 1 : 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (count - 1));
    re[i] = samples[first + i] * w;
    gain += w;
  }
  fftFwd(re, im, size);
  const db = new Float32Array(size / 2 + 1);
  let peak = -1;
  for (let k = 0; k < db.length; k++) {
    // One-sided sinusoidal peak amplitude, corrected for coherent window gain.
    const scale = k === 0 || k === size / 2 ? 1 : 2;
    const mag = Math.hypot(re[k], im[k]) * scale / gain;
    db[k] = 20 * Math.log10(mag);
    if (mag > 0 && (peak < 0 || db[k] > db[peak])) peak = k;
  }
  return { db, binHz: rate / size, peak };
}

const left = 54, right = 22, top = 16, bottom = 26;
const floor = -100;
const hz = (v: number) => Number(v.toFixed(1)) + ' Hz';
const level = (db: number) => (Number.isFinite(db) ? db.toFixed(1) : '−∞') + ' dBFS';
const reading = (s: Spectrum, bin: number) => hz(s.binHz * bin) + ' · ' + level(s.db[bin]);

function draw(canvas: HTMLCanvasElement, data: Spectrum | null, cursorX: number | null, readout: HTMLElement) {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  const width = w - left - right, height = h - top - bottom;
  if (width < 1 || height < 1) return;
  const ratio = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(w * ratio)) canvas.width = Math.round(w * ratio);
  if (canvas.height !== Math.round(h * ratio)) canvas.height = Math.round(h * ratio);
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.font = '11px Consolas, monospace';
  ctx.fillStyle = '#b7cada';
  readout.hidden = true;
  if (!data) {
    ctx.fillText('Choose a frame containing 1 to 1,048,576 samples.', left, h / 2);
    return;
  }

  const { db, binHz, peak } = data;
  const last = db.length - 1;
  const maxHz = last * binHz;
  const x = (i: number) => left + width * i / last;
  const y = (v: number) => top + height * Math.max(0, Math.min(1, v / floor));
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#293949';
  ctx.beginPath();
  ctx.textAlign = 'right';
  const stepDb = height < 100 ? 50 : 20;
  for (let v = 0; v >= floor; v -= stepDb) {
    ctx.moveTo(left, y(v));
    ctx.lineTo(w - right, y(v));
    ctx.fillText(v === 0 ? '0 dBFS' : String(v), left - 8, y(v) + 4);
  }
  const rough = maxHz / Math.max(1, Math.floor(width / 85));
  const base = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].find(n => n * base >= rough)! * base;
  ctx.textAlign = 'center';
  for (let f = 0; f < maxHz - step * 0.55; f += step) {
    const px = left + width * f / maxHz;
    ctx.moveTo(px, top);
    ctx.lineTo(px, h - bottom);
    ctx.fillText(String(f), px, h - 8);
  }
  ctx.stroke();
  ctx.textAlign = 'right';
  ctx.fillText(hz(maxHz), w - right + 6, h - 8);

  // Retain narrow peaks even if multiple frequency bins share a screen pixel.
  ctx.beginPath();
  const stride = Math.max(1, Math.floor(last / width));
  for (let i = 0; i <= last; i += stride) {
    let best = i;
    for (let j = i + 1; j < Math.min(i + stride, db.length); j++) {
      if (db[j] > db[best]) best = j;
    }
    ctx.lineTo(x(best), y(db[best]));
  }
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#5be0ed';
  ctx.stroke();
  ctx.lineTo(w - right, h - bottom);
  ctx.lineTo(left, h - bottom);
  const fill = ctx.createLinearGradient(0, top, 0, h - bottom);
  fill.addColorStop(0, 'rgba(54,203,224,.40)');
  fill.addColorStop(1, 'rgba(54,203,224,.03)');
  ctx.fillStyle = fill;
  ctx.fill();

  const mark = (i: number, color: string) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x(i), y(db[i]), 3.4, 0, 2 * Math.PI);
    ctx.fill();
  };
  if (peak >= 0) mark(peak, '#ffc078');
  if (cursorX === null || cursorX < left || cursorX > w - right) return;
  const bin = Math.round((cursorX - left) / width * last);
  ctx.strokeStyle = '#b7cada';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x(bin), top);
  ctx.lineTo(x(bin), h - bottom);
  ctx.stroke();
  mark(bin, '#ffffff');
  readout.hidden = false;
  readout.textContent = reading(data, bin);
  readout.style.left = Math.max(0, cursorX > w / 2 ? cursorX - readout.offsetWidth - 10 : cursorX + 10) + 'px';
}

export function initSpectrum(chooseChannel: (index: number) => void) {
  const panel = document.getElementById('frame-spectrum')!;
  const canvas = document.getElementById('spectrum-canvas') as HTMLCanvasElement;
  const readout = document.getElementById('spectrum-readout')!;
  const name = document.getElementById('spectrum-track')!;
  const time = document.getElementById('spectrum-time')!;
  const peak = document.getElementById('spectrum-peak')!;
  const channel = document.getElementById('spectrum-channel') as HTMLSelectElement;
  let cursor: number | null = null;
  let spectrum: Spectrum | null = null;
  let key = '', viewKey = '';
  let marked: HTMLElement[] = [];
  const paint = () => { if (!panel.hidden) draw(canvas, spectrum, cursor, readout); };
  new ResizeObserver(paint).observe(canvas);
  canvas.addEventListener('pointermove', e => { cursor = e.clientX - canvas.getBoundingClientRect().left; paint(); });
  canvas.addEventListener('pointerleave', () => { cursor = null; paint(); });
  channel.addEventListener('change', () => {
    chooseChannel(channel.selectedIndex);
    channel.blur();
  });

  return (t: Track | undefined, index: number) => {
    if (!settings.spectrum || !t?.loaded) {
      if (panel.hidden) return;
      panel.hidden = true;
      for (const lane of marked) lane.classList.remove('spectrum-frame');
      marked = [];
      spectrum = null;
      key = viewKey = '';
      return;
    }
    const ch = t.activeCh ?? 0;
    const nextKey = [t.id, ch, index, settings.frameMs].join('/');
    const nextView = [nextKey, t.viewStart, t.viewEnd].join('/');
    if (nextView === viewKey) return;
    viewKey = nextView;
    const { start, end } = frameRange(index, t.duration, settings.frameMs);
    for (const lane of marked) lane.classList.remove('spectrum-frame');
    const lane = t.chViews[ch] ?? t;
    marked = [lane.wrapper, lane.waveformWrapper].filter((el): el is HTMLElement => !!el);
    const span = t.viewEnd - t.viewStart;
    if (span > 0 && start < t.viewEnd && end > t.viewStart) {
      for (const el of marked) {
        el.style.setProperty('--frame-left', (start - t.viewStart) * 100 / span + '%');
        el.style.setProperty('--frame-width', (end - start) * 100 / span + '%');
        el.classList.add('spectrum-frame');
      }
    }
    if (key === nextKey) return;
    key = nextKey;
    panel.hidden = false;
    name.textContent = name.title = t.name;
    const count = t.buffer.numberOfChannels;
    if (channel.options.length !== count) {
      channel.replaceChildren();
      for (let i = 0; i < count; i++) channel.add(new Option('Ch ' + (i + 1)));
    }
    channel.hidden = count === 1;
    channel.selectedIndex = ch;
    time.textContent = 'Frame ' + index + ' · ' + Number((start * 1000).toFixed(3)) +
      '–' + Number((end * 1000).toFixed(3)) + ' ms';
    spectrum = analyzeFrame(t.buffer.getChannelData(ch), t.buffer.sampleRate, start, end);
    peak.textContent = !spectrum ? '' : spectrum.peak < 0 ? 'Silence' : 'Peak ' + reading(spectrum, spectrum.peak);
    paint();
  };
}
