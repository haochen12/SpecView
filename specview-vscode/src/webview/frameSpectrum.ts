import { frameRange, settings } from './frames';
import { createColumn, writeColumn } from './spectrogram';
import type { Track } from './types';

export function analyzeFrame(samples: Float32Array, rate: number, start: number, end: number, nyquist = rate / 2) {
  const first = Math.max(0, Math.ceil(start * rate - 1e-7));
  const last = Math.min(samples.length, Math.ceil(end * rate - 1e-7));
  const count = last - first;
  if (count < 1 || count > 1048576) return null;

  // Restrict every window to this frame, including the two padded edges.
  const frame = samples.subarray(first, last);
  // Normally five windows per frame duration, capped at 8 ms for temporal detail.
  // For long frames widen the window to keep at least 50% overlap at 128 columns.
  const length = Math.max(3, Math.round(Math.min(count / 5, rate * .008)), Math.ceil(count / 64));
  const width = Math.min(count, 128, Math.ceil(count * 16 / length));
  const hop = count / width;
  const fft = 2 ** Math.ceil(Math.log2(length)) * (length <= 1024 ? 2 : 1);
  const maxHz = Math.min(nyquist, rate / 2);
  const height = 257;
  const columnAt = createColumn(rate, maxHz, length, fft, height);
  const columns = Array.from({ length: width }, (_, x) => columnAt(frame, Math.floor((x + .5) * hop)));
  return { columns, height, maxHz, durationMs: (end - start) * 1000,
    windowMs: length * 1000 / rate, hopMs: hop * 1000 / rate };
}

type FrameData = NonNullable<ReturnType<typeof analyzeFrame>>;
type Cursor = { x: number; y: number };

function renderFrame(data: FrameData) {
  const bitmap = document.createElement('canvas');
  bitmap.width = data.columns.length;
  bitmap.height = data.height;
  const ctx = bitmap.getContext('2d')!;
  const image = ctx.createImageData(bitmap.width, bitmap.height);
  data.columns.forEach((column, x) => writeColumn(image.data, bitmap.width, x, column));
  ctx.putImageData(image, 0, 0);
  return { bitmap, durationMs: data.durationMs, maxHz: data.maxHz };
}

const left = 66, right = 28, top = 14, bottom = 26;
const ms = (v: number) => Number(v.toFixed(3)) + ' ms';

function draw(canvas: HTMLCanvasElement, data: ReturnType<typeof renderFrame> | null,
              cursor: Cursor | null, readout: HTMLElement) {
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

  const { bitmap, maxHz, durationMs } = data;
  ctx.drawImage(bitmap, left, top, width, height);
  ctx.strokeStyle = 'rgba(200,220,245,.19)';
  ctx.beginPath();
  ctx.textAlign = 'right';
  const rows = height < 100 ? 2 : 4;
  for (let i = 0; i <= rows; i++) {
    const y = top + height * (1 - i / rows);
    ctx.moveTo(left, y);
    ctx.lineTo(w - right, y);
    ctx.fillText(Math.round(maxHz * i / rows) + (i === rows ? ' Hz' : ''), left - 8, y + 4);
  }
  const ticks = width >= 720 ? 8 : width >= 360 ? 4 : width >= 180 ? 2 : 1;
  for (let i = 0; i <= ticks; i++) {
    const x = left + width * i / ticks;
    ctx.moveTo(x, top);
    ctx.lineTo(x, h - bottom);
    ctx.textAlign = i === ticks ? 'right' : 'center';
    ctx.fillText(ms(durationMs * i / ticks), i === ticks ? x + 12 : x, h - 8);
  }
  ctx.stroke();

  if (!cursor || cursor.x < left || cursor.x > w - right || cursor.y < top || cursor.y > h - bottom) return;
  const { x, y } = cursor;
  ctx.strokeStyle = '#e5f4ff';
  ctx.beginPath();
  ctx.moveTo(x, top);
  ctx.lineTo(x, h - bottom);
  ctx.moveTo(left, y);
  ctx.lineTo(w - right, y);
  ctx.stroke();
  readout.hidden = false;
  readout.textContent = ms(durationMs * (x - left) / width) + ' · ' +
    Math.round(maxHz * (h - bottom - y) / height) + ' Hz';
  readout.style.left = Math.max(0, x > w / 2 ? x - readout.offsetWidth - 10 : x + 10) + 'px';
}

export function initSpectrum(chooseChannel: (index: number) => void) {
  const panel = document.getElementById('frame-spectrum')!;
  const canvas = document.getElementById('spectrum-canvas') as HTMLCanvasElement;
  const readout = document.getElementById('spectrum-readout')!;
  const name = document.getElementById('spectrum-track')!;
  const time = document.getElementById('spectrum-time')!;
  const info = document.getElementById('spectrum-analysis')!;
  const channel = document.getElementById('spectrum-channel') as HTMLSelectElement;
  let cursor: Cursor | null = null;
  let spectrum: ReturnType<typeof renderFrame> | null = null;
  let key = '', viewKey = '';
  let marked: HTMLElement[] = [];
  const paint = () => { if (!panel.hidden) draw(canvas, spectrum, cursor, readout); };
  new ResizeObserver(paint).observe(canvas);
  canvas.addEventListener('pointermove', e => {
    const rect = canvas.getBoundingClientRect();
    cursor = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    paint();
  });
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
      cursor = null;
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
    const data = analyzeFrame(t.buffer.getChannelData(ch), t.buffer.sampleRate, start, end, t.nyquist);
    spectrum = data && renderFrame(data);
    info.textContent = data ? 'Window ' + ms(data.windowMs) + ' · Hop ' + ms(data.hopMs) : '';
    paint();
  };
}
