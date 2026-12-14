"use client";
import { useEffect, useRef, useState } from "react";
import type { Snapshot } from "@/shared/protocol";
import { t } from "@/shared/i18n";
import { Engine, type HudExtra } from "../game/engine";
import { gameClient } from "../network/client";
import Hud, { type Toast } from "./Hud";
import SettingsPanel from "./SettingsPanel";

export default function GameView({ onLeave }: { onLeave: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const [snap, setSnap] = useState<Snapshot | null>(gameClient.snap);
  const [hud, setHud] = useState<HudExtra | null>(null);
  const [black, setBlack] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    if (!box.current) return;
    let cancelled = false;
    let engine: Engine | null = null;
    try {
      engine = new Engine(box.current, gameClient);
      engineRef.current = engine;
      engine.onHud = (h) => { setHud({ ...h, pings: [...h.pings], captions: [...h.captions] }); setBlack(engine ? engine.blackout : 0); };
      void engine.init().catch((e) => { if (!cancelled) setFailed(String(e?.message ?? e)); });
    } catch (e) {
      setFailed(String((e as Error)?.message ?? e));
    }
    const offSnap = gameClient.onSnapshot((s) => setSnap(s));
    let tid = 1;
    const offEvt = gameClient.onEvent((e) => {
      if (e.k !== "msg") return;
      const id = tid++;
      setToasts((l) => [...l.slice(-4), { id, text: t(e.m, e.p), t: Date.now() }]);
      setTimeout(() => setToasts((l) => l.filter((x) => x.id !== id)), 4200);
    });
    return () => { cancelled = true; offSnap(); offEvt(); engine?.dispose(); engineRef.current = null; };
  }, []);

  if (failed) {
    return (
      <div className="grid h-full place-items-center bg-black p-6 text-center text-stone-200">
        <div><p className="text-xl text-red-400">3D başlatılamadı (WebGL gerekli)</p><p className="mt-2 text-sm text-stone-400">{failed}</p>
          <button onClick={onLeave} className="mt-4 rounded bg-stone-700 px-4 py-2">{t("common.leave")}</button></div>
      </div>
    );
  }
  const locked = hud?.locked ?? false;
  return (
    <div className="relative h-full w-full overflow-hidden bg-black">
      <div ref={box} className="absolute inset-0" />
      {snap && hud && <Hud snap={snap} hud={hud} toasts={toasts} blackout={black} />}
      {!snap && <div className="absolute inset-0 grid place-items-center text-stone-300">{t("common.connecting")}</div>}
      {snap && !locked && !settingsOpen && (
        <div className="absolute inset-0 z-30 grid place-items-center bg-black/65 p-4" onClick={() => engineRef.current?.lock()}>
          <div className="w-full max-w-sm rounded-lg border border-amber-900/50 bg-stone-950/95 p-6 text-center" onClick={(e) => e.stopPropagation()}>
            <p className="mb-1 text-2xl font-bold text-amber-100">{t("hud.resume")}</p>
            <p className="mb-4 text-sm text-red-300">{t("hud.pause")}</p>
            <button onClick={() => engineRef.current?.lock()} className="mb-2 w-full rounded bg-amber-700 py-2 font-semibold hover:bg-amber-600">{t("hud.resume")}</button>
            <button onClick={() => setSettingsOpen(true)} className="mb-2 w-full rounded border border-stone-600 py-2 hover:bg-stone-800">{t("menu.settings")}</button>
            <button onClick={onLeave} className="w-full rounded border border-red-900 py-2 text-red-300 hover:bg-red-950">{t("common.leave")}</button>
            <p className="mt-3 text-xs text-stone-500">{snap.you.role === "hunter" ? t("hud.controlsHunter") : t("hud.controls")}</p>
          </div>
        </div>
      )}
      {settingsOpen && <SettingsPanel onClose={() => setSettingsOpen(false)} />}
    </div>
  );
}
