import { defaults, type FrameSettings } from '../frameSettings';
import type { Track } from './types';

export const settings = { ...defaults };

// Frame indices are global and zero-based, including when zoomed or panned.
export function frameAt(time: number, duration: number, ms: number): number {
  const last = Math.ceil(duration * 1000 / ms - 1e-9) - 1;
  return Math.max(0, Math.min(last, Math.floor(time * 1000 / ms + 1e-9)));
}

export function frameRange(index: number, duration: number, ms: number) {
  return { start: index * ms / 1000, end: Math.min(duration, (index + 1) * ms / 1000) };
}

export function snapRange(start: number, end: number, duration: number, ms: number) {
  const first = frameAt(start, duration, ms);
  const after = Math.max(first + 1, Math.ceil(end * 1000 / ms - 1e-9));
  return { start: first * ms / 1000, end: Math.min(duration, after * ms / 1000) };
}

export function currentFrame(t: Track, pos: number): number {
  // At the exclusive end of a preview, keep the last audible frame selected.
  const range = t.selection;
  if (range && pos >= range.end) {
    return Math.max(0, Math.ceil(range.end * 1000 / settings.frameMs - 1e-9) - 1);
  }
  return frameAt(pos, t.duration, settings.frameMs);
}

export function drawFrameGrid(t: Track): void {
  const span = t.viewEnd - t.viewStart;
  const ms = settings.frameMs;
  const lanes = t.chViews.length ? t.chViews : [t];
  for (const lane of lanes) {
    const width = lane.canvas?.width ?? 0;
    const pitch = ms * width / (1000 * span);
    for (const wrapper of [lane.wrapper, lane.waveformWrapper]) {
      if (!wrapper) continue;
      let overlay = wrapper.querySelector<HTMLElement>('.frame-overlay');
      if (!settings.grid || !t.loaded || span <= 0 || !Number.isFinite(pitch) || pitch < 5) {
        overlay?.remove();
        continue;
      }
      if (!overlay) {
        overlay = document.createElement('div');
        overlay.className = 'frame-overlay';
        overlay.setAttribute('aria-hidden', 'true');
        wrapper.appendChild(overlay);
      }
      const origin = t.viewStart * 1000 / ms;
      const offset = (Math.ceil(origin) - origin) * pitch;
      overlay.style.background = 'repeating-linear-gradient(90deg, rgba(180,222,255,.28) ' +
        offset + 'px ' + (offset + 1) + 'px, transparent ' + (offset + 1) + 'px ' + (offset + pitch) + 'px)';
      overlay.replaceChildren();
      if (wrapper !== lane.wrapper || pitch < 44) continue;
      for (let i = Math.floor(origin); i < t.viewEnd * 1000 / ms; i++) {
        const x = (i + 0.5 - origin) * pitch;
        const halfWidth = (String(i).length + 2) * 3.2;
        if (x < halfWidth || x + halfWidth > width || halfWidth * 2 > pitch) continue;
        const label = document.createElement('span');
        label.style.left = x + 'px';
        label.textContent = '#' + i;
        overlay.appendChild(label);
      }
    }
  }
}

export function initFrameControls(
  preview: (delta: number) => void,
  redraw: (spectrumChanged: boolean) => void,
  save: (settings: FrameSettings) => void,
) {
  const field = (id: string) => document.getElementById(id) as HTMLInputElement;
  const frame = field('frame-ms'), grid = field('frame-grid'), snap = field('frame-snap');
  const spectrum = field('show-spectrum'), playOnStep = field('play-on-step');
  const win = field('window-ms'), hop = field('hop-ms');
  function apply(next: FrameSettings, persist = true) {
    const spectrumChanged = next.windowMs !== settings.windowMs || next.hopMs !== settings.hopMs;
    const viewChanged = settings.grid !== next.grid || settings.frameMs !== next.frameMs ||
      next.spectrum !== settings.spectrum;
    Object.assign(settings, next);
    frame.valueAsNumber = settings.frameMs;
    grid.checked = settings.grid;
    snap.checked = settings.snap;
    spectrum.checked = settings.spectrum;
    playOnStep.checked = settings.playOnStep;
    win.valueAsNumber = settings.windowMs;
    hop.valueAsNumber = settings.hopMs;
    if (viewChanged || spectrumChanged) redraw(spectrumChanged);
    if (persist) save({ ...settings });
  }
  apply(defaults, false);
  frame.addEventListener('change', () => {
    if (!frame.reportValidity()) { frame.valueAsNumber = settings.frameMs; return; }
    settings.frameMs = frame.valueAsNumber;
    redraw(false);
    save({ ...settings });
  });
  frame.addEventListener('keydown', e => { if (e.key === 'Enter') frame.blur(); });
  grid.addEventListener('change', () => {
    settings.grid = grid.checked;
    redraw(false);
    save({ ...settings });
  });
  snap.addEventListener('change', () => {
    settings.snap = snap.checked;
    save({ ...settings });
  });
  spectrum.addEventListener('change', () => {
    settings.spectrum = spectrum.checked;
    redraw(false);
    save({ ...settings });
  });
  playOnStep.addEventListener('change', () => {
    settings.playOnStep = playOnStep.checked;
    save({ ...settings });
  });
  document.getElementById('stft-form')!.addEventListener('submit', e => {
    e.preventDefault();
    apply({ ...settings, windowMs: win.valueAsNumber, hopMs: hop.valueAsNumber });
  });
  document.getElementById('frame-reset')!.addEventListener('click', () => apply(defaults));
  for (const [delta, id] of ['frame-prev', 'frame-play', 'frame-next'].entries()) {
    document.getElementById(id)!.addEventListener('click', () => preview(delta - 1));
  }
  return (saved: FrameSettings) => apply(saved, false);
}
