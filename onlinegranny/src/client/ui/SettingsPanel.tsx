"use client";
import { useEffect, useState } from "react";
import { t } from "@/shared/i18n";
import { audio } from "../audio/audio";
import { settings, subscribeSettings, updateSettings, type Quality } from "../settings";

function Slider({ label, value, min, max, step, onChange, fmt }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; fmt?: (v: number) => string }) {
  return (
    <label className="block text-sm">
      <div className="mb-1 flex justify-between text-stone-300"><span>{label}</span><span className="text-amber-200">{fmt ? fmt(value) : value}</span></div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-amber-500" />
    </label>
  );
}
function Check({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-3 text-sm text-stone-200">
      <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 accent-amber-500" />{label}
    </label>
  );
}

export default function SettingsPanel({ onClose }: { onClose: () => void }) {
  const [, force] = useState(0);
  useEffect(() => subscribeSettings(() => force((n) => n + 1)), []);
  const set = (p: Partial<typeof settings>) => { updateSettings(p); audio.applyVolumes(); };
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/80 p-4" role="dialog" aria-modal="true">
      <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-lg border border-amber-900/50 bg-stone-950 p-6 shadow-2xl">
        <h2 className="mb-4 text-2xl font-bold tracking-wide text-amber-100">{t("set.title")}</h2>
        <div className="space-y-4">
          <div>
            <div className="mb-1 text-sm text-stone-300">{t("set.quality")}</div>
            <div className="flex gap-2">
              {(["low", "medium", "high"] as Quality[]).map((q) => (
                <button key={q} onClick={() => set({ quality: q })} className={`flex-1 rounded border px-3 py-2 text-sm ${settings.quality === q ? "border-amber-400 bg-amber-900/40 text-amber-100" : "border-stone-700 text-stone-300 hover:bg-stone-800"}`}>{t(`set.${q}`)}</button>
              ))}
            </div>
            <p className="mt-1 text-xs text-stone-500">{t("set.note")}</p>
          </div>
          <Slider label={t("set.sens")} value={settings.sens} min={0.3} max={3} step={0.05} onChange={(v) => set({ sens: v })} fmt={(v) => v.toFixed(2)} />
          <Slider label={t("set.fov")} value={settings.fov} min={60} max={100} step={1} onChange={(v) => set({ fov: v })} />
          <Slider label={t("set.master")} value={settings.master} min={0} max={1} step={0.01} onChange={(v) => set({ master: v })} fmt={pct} />
          <Slider label={t("set.music")} value={settings.music} min={0} max={1} step={0.01} onChange={(v) => set({ music: v })} fmt={pct} />
          <Slider label={t("set.sfx")} value={settings.sfx} min={0} max={1} step={0.01} onChange={(v) => set({ sfx: v })} fmt={pct} />
          <Slider label={t("set.amb")} value={settings.amb} min={0} max={1} step={0.01} onChange={(v) => set({ amb: v })} fmt={pct} />
          <Check label={t("set.reduceMotion")} value={settings.reduceMotion} onChange={(v) => set({ reduceMotion: v })} />
          <Check label={t("set.reduceFx")} value={settings.reduceFx} onChange={(v) => set({ reduceFx: v })} />
          <Check label={t("set.captions")} value={settings.captions} onChange={(v) => set({ captions: v })} />
        </div>
        <button onClick={onClose} className="mt-6 w-full rounded bg-amber-700 px-4 py-2 font-semibold text-white hover:bg-amber-600">{t("common.close")}</button>
      </div>
    </div>
  );
}
