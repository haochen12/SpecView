export interface FrameSettings {
  frameMs: number;
  grid: boolean;
  snap: boolean;
  spectrum: boolean;
  playOnStep: boolean;
  windowMs: number;
  hopMs: number;
}

export const defaults: FrameSettings = {
  frameMs: 40, grid: true, snap: false, spectrum: true, playOnStep: true, windowMs: 40, hopMs: 10,
};

export function validSettings(value: unknown): value is FrameSettings {
  if (!value || typeof value !== 'object') return false;
  const s = value as FrameSettings;
  return Number.isFinite(s.frameMs) && s.frameMs >= 0.1 &&
    Number.isFinite(s.windowMs) && s.windowMs >= 1 && s.windowMs <= 200 &&
    Number.isFinite(s.hopMs) && s.hopMs >= 0.1 && s.hopMs <= 200 &&
    typeof s.spectrum === 'boolean' && typeof s.playOnStep === 'boolean' &&
    typeof s.grid === 'boolean' && typeof s.snap === 'boolean';
}
