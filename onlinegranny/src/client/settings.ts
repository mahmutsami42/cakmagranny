export type Quality = "low" | "medium" | "high";
export interface GameSettings {
  quality: Quality;
  sens: number; // 0.3 .. 3
  fov: number; // 60 .. 100
  master: number;
  music: number;
  sfx: number;
  amb: number;
  reduceMotion: boolean;
  reduceFx: boolean;
  captions: boolean;
}

export const defaultSettings: GameSettings = {
  quality: "medium", sens: 1, fov: 75, master: 0.8, music: 0.5, sfx: 0.9, amb: 0.6, reduceMotion: false, reduceFx: false, captions: true,
};

// Mutable singleton read live by the engine and audio code.
export const settings: GameSettings = { ...defaultSettings };
const listeners = new Set<() => void>();

export function loadSettings() {
  if (typeof window === "undefined") return;
  try {
    const raw = localStorage.getItem("hollow.settings");
    if (raw) Object.assign(settings, JSON.parse(raw));
  } catch { /* ignore corrupt storage */ }
}
export function updateSettings(patch: Partial<GameSettings>) {
  Object.assign(settings, patch);
  try { localStorage.setItem("hollow.settings", JSON.stringify(settings)); } catch { /* ignore */ }
  listeners.forEach((l) => l());
}
export function subscribeSettings(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
