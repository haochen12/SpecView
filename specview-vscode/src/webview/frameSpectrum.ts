import { frameAt, frameRange, settings } from './frames';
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
type Cursor = { x: number; y: number | null };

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

const left = 61, right = 17, top = 12, bottom = 23;
const ms = (v: number) => Number(v.toFixed(3)) + ' ms';

function draw(canvas: HTMLCanvasElement, data: ReturnType<typeof renderFrame> | null,
              cursor: Cursor) {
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
  if (!data) {
    ctx.fillText('Frame requires 1 to 1,048,576 samples.', 12, h / 2, w - 24);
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
  const ticks = width >= 280 && durationMs < 1000 ? 4 : width >= 160 ? 2 : 1;
  for (let i = 0; i <= ticks; i++) {
    const x = left + width * i / ticks;
    ctx.moveTo(x, top);
    ctx.lineTo(x, h - bottom);
    ctx.textAlign = i === ticks ? 'right' : 'center';
    ctx.fillText(ms(durationMs * i / ticks), i === ticks ? x + 12 : x, h - 8);
  }
  ctx.stroke();

  // The pointer stays on the source lane. A waveform has no frequency axis.
  const x = left + cursor.x * width;
  ctx.strokeStyle = '#e5f4ff';
  ctx.beginPath();
  ctx.moveTo(x, top);
  ctx.lineTo(x, h - bottom);
  if (cursor.y !== null) {
    const y = top + cursor.y * height;
    ctx.moveTo(left, y);
    ctx.lineTo(w - right, y);
  }
  ctx.stroke();
}

export function popupPosition(x: number, y: number, w: number, h: number, vw: number, vh: number) {
  const gap = 16, edge = 6;
  const clamp = (v: number, max: number) => Math.max(edge, Math.min(v, max - edge));
  const px = x + gap + w <= vw - edge ? x + gap : x - gap - w >= edge ? x - gap - w : x - w / 2;
  const py = y + gap + h <= vh - edge ? y + gap : y - gap - h;
  return { left: clamp(px, vw - w), top: clamp(py, vh - h) };
}

// Hover spans use the applied Window. Keep playback frame numbers meaningful
// when the playback grid and preview windows have different durations.
export function hoverWindow(seconds: number, duration: number) {
  const { windowMs, frameMs } = settings;
  const index = frameAt(seconds, duration, windowMs);
  const { start, end } = frameRange(index, duration, windowMs);
  const label = (windowMs === frameMs ? 'Frame ' : 'Window ') + index;
  return { start, end, label };
}

interface Hover {
  lane: HTMLElement;
  track: Track;
  channel: number;
  x: number;
  y: number;
}

export function initSpectrum() {
  const panel = document.getElementById('frame-spectrum')!;
  const canvas = document.getElementById('spectrum-canvas') as HTMLCanvasElement;
  const readout = document.getElementById('spectrum-readout')!;
  const name = document.getElementById('spectrum-track')!;
  const time = document.getElementById('spectrum-time')!;
  const channelLabel = document.getElementById('spectrum-channel')!;
  let hover: Hover | null = null;
  let pending = 0;
  let key = '';
  let spectrum: ReturnType<typeof renderFrame> | null = null;

  function hide() {
    if (!hover) return;
    cancelAnimationFrame(pending);
    pending = 0;
    hover.lane.classList.remove('spectrum-frame');
    hover = null;
    panel.hidden = true;
  }

  function paint() {
    pending = 0;
    if (!hover) return;
    const { lane, track, channel, x, y } = hover;
    const rect = lane.getBoundingClientRect();
    const span = track.viewEnd - track.viewStart;
    if (!settings.spectrum || !track.loaded || !lane.isConnected || !rect.width || !rect.height ||
        span <= 0 || x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return hide();

    const seconds = track.viewStart + span * (x - rect.left) / rect.width;
    const { start, end, label } = hoverWindow(seconds, track.duration);
    const nextKey = [track.id, channel, start, end, label].join('/');
    if (key !== nextKey) {
      key = nextKey;
      name.textContent = track.name;
      channelLabel.textContent = track.isMulti ? 'Ch ' + (channel + 1) : '';
      time.textContent = label + ' · ' + Number((start * 1000).toFixed(3)) + '–' + ms(end * 1000);
      const data = analyzeFrame(track.buffer.getChannelData(channel), track.buffer.sampleRate,
        start, end, track.nyquist);
      spectrum = data && renderFrame(data);
    }
    lane.style.setProperty('--frame-left', (start - track.viewStart) * 100 / span + '%');
    lane.style.setProperty('--frame-width', (end - start) * 100 / span + '%');
    lane.classList.add('spectrum-frame');

    const rel = Math.max(0, Math.min(end - start, seconds - start));
    const row = lane.classList.contains('spec-wrapper') ? (y - rect.top) / rect.height : null;
    readout.textContent = spectrum ? '+' + ms(rel * 1000) +
      (row === null ? '' : ' · ' + Math.round((1 - row) * spectrum.maxHz) + ' Hz') : '';
    panel.hidden = false;
    const pos = popupPosition(x, y, panel.offsetWidth, panel.offsetHeight, window.innerWidth, window.innerHeight);
    panel.style.left = pos.left + 'px';
    panel.style.top = pos.top + 'px';
    draw(canvas, spectrum, { x: rel / (end - start), y: row });
  }

  function refresh() {
    if (hover && !pending) pending = requestAnimationFrame(paint);
  }

  function bind(lane: HTMLElement, track: Track, channel = 0) {
    lane.addEventListener('pointermove', e => {
      if (!settings.spectrum || !track.loaded || e.buttons || e.pointerType === 'touch') return hide();
      if (hover && hover.lane !== lane) hide();
      hover = { lane, track, channel, x: e.clientX, y: e.clientY };
      refresh();
    });
    lane.addEventListener('pointerleave', hide);
    lane.addEventListener('pointercancel', hide);
  }

  window.addEventListener('pointerdown', hide, true);
  window.addEventListener('scroll', hide, true);
  window.addEventListener('blur', hide);
  window.addEventListener('resize', hide);
  document.addEventListener('visibilitychange', hide);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' || e.key === 'Delete' || e.key === 'Backspace') hide();
  });
  return { bind, hide, refresh };
}
