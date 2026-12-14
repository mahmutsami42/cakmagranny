"use client";
import type { ObjId, PingKind, Snapshot } from "@/shared/protocol";
import { RULES } from "@/shared/constants";
import { t } from "@/shared/i18n";
import { settings } from "../settings";
import type { HudExtra } from "../game/engine";
import MapView from "./MapView";

const OBJ: ObjId[] = ["frontKey", "boltCutters", "carKey", "fuelCan"];
const ICON: Record<string, string> = { frontKey: "🗝️", boltCutters: "✂️", carKey: "🔑", fuelCan: "⛽", freeze: "❄️", flash: "💡" };
const PING_ICON: Record<PingKind, string> = { item: "📦", help: "🆘", exit: "🚪", danger: "⚠️" };
const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
export interface Toast { id: number; text: string; t: number }

export default function Hud({ snap, hud, toasts, blackout }: { snap: Snapshot; hud: HudExtra; toasts: Toast[]; blackout: number }) {
  const y = snap.you;
  const hunter = y.role === "hunter";
  const fxScale = settings.reduceFx ? 0.45 : 1;
  const wheelLabels: Record<PingKind, string> = {
    item: t(hunter ? "ping.item.h" : "ping.item"), help: t(hunter ? "ping.help.h" : "ping.help"),
    exit: t(hunter ? "ping.exit.h" : "ping.exit"), danger: t(hunter ? "ping.danger.h" : "ping.danger"),
  };
  const blind = y.blindLeft > 0 ? Math.min(1, y.blindLeft / 0.6, (5 - y.blindLeft) / 0.12 + 0.2) * 0.96 * (settings.reduceFx ? 0.65 : 1) : 0;
  const objState = (o: ObjId) => (y.obj.includes(o) ? "carry" : snap.objFound.includes(o) ? "found" : "unknown");
  const front = snap.exits.front, car = snap.exits.car;
  return (
    <div className="pointer-events-none absolute inset-0 select-none text-stone-100">
      {/* vignette */}
      <div className="absolute inset-0" style={{ background: "radial-gradient(ellipse at center, rgba(0,0,0,0) 55%, rgba(0,0,0,0.55) 100%)" }} />
      {/* effects */}
      {blind > 0 && <div className="absolute inset-0 bg-black transition-opacity" style={{ opacity: blind }} />}
      {y.frozenLeft > 0 && <div className="absolute inset-0" style={{ opacity: fxScale, background: "radial-gradient(ellipse at center, rgba(120,190,255,0.12) 30%, rgba(80,160,255,0.55) 100%)", boxShadow: "inset 0 0 120px rgba(150,210,255,0.6)" }} />}
      {y.slowLeft > 0 && <div className="absolute inset-0" style={{ opacity: 0.6 * fxScale, boxShadow: "inset 0 0 140px rgba(180,40,40,0.55)" }} />}
      {y.protectLeft > 0 && <div className="absolute inset-0" style={{ opacity: 0.5 * fxScale, boxShadow: "inset 0 0 100px rgba(255,240,180,0.5)" }} />}
      {blackout > 0 && <div className="absolute inset-0 bg-black" style={{ opacity: blackout }} />}
      {y.state === "downed" && (
        <div className="absolute inset-0 grid place-items-center bg-black/65 text-center">
          <div><div className="text-5xl font-black tracking-widest text-red-500">{t("hud.caught")}</div>
            <div className="mt-3 text-xl text-stone-200">{t("hud.respawnIn")} <span className="text-3xl font-bold text-amber-300">{Math.ceil(y.respawnLeft)}</span> sn</div>
            <div className="mt-2 text-stone-400">{t("hud.lives")}: {"❤".repeat(y.lives)}</div></div>
        </div>
      )}
      {y.state === "escaped" && <div className="absolute left-1/2 top-24 -translate-x-1/2 text-center"><div className="text-5xl font-black tracking-widest text-emerald-400">{t("hud.escaped")}</div><div className="mt-1 text-stone-300">{y.spectating ? `${t("hud.spectating")}: ${snap.team.find((p) => p.id === y.spectating)?.name ?? ""}` : ""}</div><div className="text-sm text-stone-400">{t("hud.spectateNext")}</div></div>}
      {y.state === "eliminated" && <div className="absolute left-1/2 top-24 -translate-x-1/2 text-center"><div className="text-5xl font-black tracking-widest text-red-500">{t("hud.eliminated")}</div><div className="mt-1 text-stone-300">{y.spectating ? `${t("hud.spectating")}: ${snap.team.find((p) => p.id === y.spectating)?.name ?? ""}` : ""}</div><div className="text-sm text-stone-400">{t("hud.spectateNext")}</div></div>}

      {/* crosshair */}
      <div className="absolute left-1/2 top-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/70" />

      {/* timer */}
      <div className="absolute left-1/2 top-3 -translate-x-1/2 text-center">
        <div className="rounded bg-black/55 px-4 py-1 text-2xl font-bold tabular-nums tracking-wider">{fmt(snap.timeLeft)}</div>
        {snap.headStartLeft > 0 && (
          <div className="mt-1 rounded bg-amber-700/85 px-3 py-1 text-sm font-semibold">{hunter ? t("hud.headStartHunter") : t("hud.headStart")} {Math.ceil(snap.headStartLeft)} sn</div>
        )}
      </div>

      {/* left: role + team */}
      <div className="absolute left-3 top-3 w-60 space-y-2 text-sm">
        <div className={`rounded px-3 py-1.5 font-bold tracking-wider ${hunter ? "bg-red-900/80" : "bg-sky-900/70"}`}>
          {hunter ? t("role.hunter") : t("role.survivor")}
          {!hunter && <span className="float-right text-red-400">{Array.from({ length: y.lives }).map(() => "❤").join("")}</span>}
        </div>
        <div className="rounded bg-black/55 p-2">
          <div className="mb-1 text-xs uppercase tracking-widest text-stone-400">{t("hud.team")}</div>
          {snap.team.filter((p) => p.role === y.role).map((p) => (
            <div key={p.id} className="flex justify-between"><span className={p.id === y.id ? "text-amber-200" : ""}>{p.name}{p.id === y.id ? ` (${t("role.you")})` : ""}</span>
              <span className="text-stone-400">{p.role === "survivor" ? (p.state === "escaped" ? "🚪" : p.state === "eliminated" ? "☠" : p.state === "downed" ? "⏳" : "❤".repeat(p.lives)) : ""}</span></div>
          ))}
        </div>
        {!hunter && (
          <div className="rounded bg-black/55 p-2">
            <div className="mb-1 text-xs uppercase tracking-widest text-stone-400">{t("hud.objectives")}</div>
            {OBJ.map((o) => { const s = objState(o); return (
              <div key={o} className={`flex items-center gap-2 ${s === "carry" ? "text-emerald-300" : s === "found" ? "text-amber-200" : "text-stone-500"}`}>
                <span>{ICON[o]}</span><span>{t(`item.${o}`)}</span><span className="ml-auto text-xs">{s === "carry" ? "✔" : s === "found" ? "•" : "?"}</span>
              </div>); })}
            <div className="mt-2 border-t border-white/10 pt-1 text-xs">
              <div>{t("exit.front")}: <b className={front.open ? "text-emerald-400" : "text-amber-200"}>{front.open ? t("exit.front.open") : front.chain ? t("exit.front.chain") : t("exit.front.locked")}</b></div>
              <div>{t("exit.car")}: <b className={car.started ? "text-emerald-400" : "text-amber-200"}>{car.departed ? t("exit.car.gone") : car.started ? t("exit.car.started") : car.fueled ? t("exit.car.ready") : t("exit.car.nofuel")}</b></div>
              <div className="mt-1 text-stone-400">{t("hud.escapeNeed")}: {snap.escapes}/{snap.required}</div>
            </div>
          </div>
        )}
      </div>

      {/* status effects */}
      <div className="absolute left-1/2 top-24 flex -translate-x-1/2 gap-2 text-sm font-semibold">
        {y.frozenLeft > 0 && <span className="rounded bg-sky-600/80 px-2 py-1">❄ {t("hud.frozen")} {y.frozenLeft.toFixed(1)}</span>}
        {y.blindLeft > 0 && <span className="rounded bg-yellow-600/80 px-2 py-1">💡 {t("hud.blinded")} {y.blindLeft.toFixed(1)}</span>}
        {y.slowLeft > 0 && <span className="rounded bg-red-800/80 px-2 py-1">🪤 {t("hud.slowed")} {y.slowLeft.toFixed(1)}</span>}
        {y.protectLeft > 0 && <span className="rounded bg-amber-600/80 px-2 py-1">✨ {t("hud.protected")}</span>}
        {y.immuneLeft > 0 && y.frozenLeft <= 0 && y.blindLeft <= 0 && <span className="rounded bg-stone-700/80 px-2 py-1">🛡 {t("hud.immune")} {y.immuneLeft.toFixed(0)}</span>}
      </div>

      {/* bottom: prompt */}
      <div className="absolute bottom-24 left-1/2 w-96 -translate-x-1/2 text-center">
        {y.hidden && <div className="mb-2 rounded bg-black/60 px-3 py-1">{t("hud.hidden")}</div>}
        {y.prompt && !y.action && (
          <div className={`inline-block rounded px-4 py-2 text-lg ${y.prompt.enabled ? "bg-black/65" : "bg-black/50 text-stone-400"}`}>
            {y.prompt.enabled && <kbd className="mr-2 rounded border border-amber-400 px-1.5 text-amber-300">E</kbd>}
            {t(y.prompt.textKey)}{y.prompt.enabled && y.prompt.dur > 0 && <span className="ml-1 text-xs text-stone-400">({y.prompt.dur}s)</span>}
          </div>
        )}
        {y.action && (
          <div className="rounded bg-black/65 px-4 py-2"><div className="mb-1 text-sm">{t(`act.${y.action.kind === "cut" ? "cut" : y.action.kind === "unlock" ? "unlock" : y.action.kind === "fuel" ? "fuel" : y.action.kind === "start" ? "start" : y.action.kind === "disarm" ? "disarm" : "search"}`)}…</div>
            <div className="h-2 overflow-hidden rounded bg-stone-700"><div className="h-full bg-amber-500" style={{ width: `${y.action.p * 100}%` }} /></div></div>
        )}
        {hud.trapPreview && <div className={`mt-2 text-sm font-semibold ${hud.trapPreview === "ok" ? "text-emerald-300" : "text-red-400"}`}>{t(hud.trapPreview === "ok" ? "hud.trapPreviewOk" : "hud.trapPreviewBad")}</div>}
      </div>

      {/* bottom-left: inventory / trap */}
      <div className="absolute bottom-10 left-3 flex items-end gap-2">
        {!hunter ? (
          <>
            {[0, 1].map((i) => (
              <div key={i} className="grid h-14 w-14 place-items-center rounded border border-white/25 bg-black/60 text-2xl" title={y.obj[i] ? t(`item.${y.obj[i]}`) : ""}>{y.obj[i] ? ICON[y.obj[i]] : ""}
                {y.obj[i] && <span className="-mt-1 text-[9px] text-stone-300">{t(`item.${y.obj[i]}`)}</span>}</div>
            ))}
            <div className="relative grid h-14 w-16 place-items-center rounded border border-sky-400/50 bg-black/60 text-2xl">
              {y.bonus ? ICON[y.bonus] : <span className="text-xs text-stone-500">{t("hud.bonusEmpty")}</span>}
              <span className="absolute -top-2 left-1 rounded bg-stone-800 px-1 text-[10px] text-amber-300">Q</span>
              {y.bonus && <span className="-mt-1 text-[9px]">{t(`item.${y.bonus}`)}</span>}
            </div>
            {y.obj.length > 0 && <span className="mb-1 text-xs text-stone-400">[X] bırak</span>}
          </>
        ) : snap.hunter ? (
          <div className="w-56 rounded bg-black/65 p-3 text-sm">
            <div className="flex justify-between"><span>{t("hud.trapCd")} [T]</span><b className={snap.hunter.cdLeft > 0 ? "text-amber-300" : "text-emerald-400"}>{snap.hunter.cdLeft > 0 ? `${snap.hunter.cdLeft.toFixed(0)} sn` : t("hud.trapReady")}</b></div>
            <div className="my-1 h-2 overflow-hidden rounded bg-stone-700"><div className="h-full bg-red-600" style={{ width: `${(1 - snap.hunter.cdLeft / RULES.trapCooldownSec) * 100}%` }} /></div>
            <div className="flex justify-between"><span>{t("hud.traps")}</span><b>{snap.hunter.traps}/{snap.hunter.maxTraps}</b></div>
          </div>
        ) : null}
      </div>

      {/* hunter minimap */}
      {hunter && snap.hunter && !hud.mapOpen && (
        <div className="absolute bottom-10 right-3 w-64">
          <div className="mb-1 text-right text-xs uppercase tracking-widest text-red-300">{t("hud.noiseMap")} (Tab)</div>
          <MapView role="hunter" markers={snap.hunter.markers} you={hud.pos} mode="mini" />
        </div>
      )}

      {/* captions */}
      {settings.captions && (
        <div className="absolute bottom-40 left-3 space-y-1 text-sm">
          {hud.captions.map((c) => (
            <div key={c.id} className="flex items-center gap-2 rounded bg-black/60 px-2 py-0.5"><span className="inline-block w-5 text-center text-amber-300" style={{ transform: `rotate(${(c.dir * 180) / Math.PI}deg)` }}>▲</span>{t(c.key)}</div>
          ))}
        </div>
      )}

      {/* toasts */}
      <div className="absolute right-3 top-3 w-72 space-y-1 text-right text-sm">
        {toasts.map((x) => <div key={x.id} className="inline-block rounded bg-black/70 px-3 py-1">{x.text}</div>)}
      </div>

      {/* ping markers */}
      {hud.pings.filter((p) => p.onScreen).map((p) => (
        <div key={p.id} className="absolute -translate-x-1/2 -translate-y-full text-center" style={{ left: p.sx, top: p.sy }}>
          <div className="text-3xl drop-shadow-[0_0_6px_rgba(0,0,0,0.9)]">{PING_ICON[p.kind]}</div>
          <div className="rounded bg-black/70 px-1 text-xs">{p.name} • {Math.round(p.dist)}m</div>
        </div>
      ))}

      {/* ping wheel */}
      {hud.wheel.open && (
        <div className="absolute inset-0 grid place-items-center bg-black/30">
          <div className="relative h-64 w-64 rounded-full border border-white/20 bg-black/60">
            {([["item", "top-2 left-1/2 -translate-x-1/2"], ["exit", "right-2 top-1/2 -translate-y-1/2"], ["danger", "bottom-2 left-1/2 -translate-x-1/2"], ["help", "left-2 top-1/2 -translate-y-1/2"]] as [PingKind, string][]).map(([k, pos]) => (
              <div key={k} className={`absolute ${pos} w-24 rounded px-2 py-2 text-center text-sm ${hud.wheel.sel === k ? "bg-amber-500 text-black" : "bg-stone-800/90"}`}><div className="text-2xl">{PING_ICON[k]}</div>{wheelLabels[k]}</div>
            ))}
            <div className="absolute inset-0 grid place-items-center px-16 text-center text-[10px] text-stone-400">{t("ping.wheel")}</div>
          </div>
        </div>
      )}

      {/* big map */}
      {hud.mapOpen && (
        <div className="pointer-events-auto absolute inset-4 overflow-auto rounded-lg border border-amber-900/50 bg-black/90 p-4">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-lg font-bold text-amber-100">{hunter ? t("hud.noiseMap") : t("hud.map")}</h3>
            <span className="text-xs text-stone-400">{hunter ? t("hud.mapLegendHunter") : t("hud.mapLegendSurvivor")}</span>
          </div>
          <MapView role={y.role} markers={snap.hunter?.markers ?? []} you={hud.pos} mode="full" />
          {!hunter && (
            <div className="mt-3 grid gap-2 text-sm md:grid-cols-2">
              <div className="rounded bg-stone-900 p-3">
                {OBJ.map((o) => <div key={o} className={objState(o) === "carry" ? "text-emerald-300" : objState(o) === "found" ? "text-amber-200" : "text-stone-500"}>{ICON[o]} {t(`item.${o}`)} — {objState(o) === "carry" ? "sende" : objState(o) === "found" ? "bulundu" : "bilinmiyor"}</div>)}
              </div>
              <div className="rounded bg-stone-900 p-3">{t("exit.front")}: {front.open ? t("exit.front.open") : front.chain ? t("exit.front.chain") : t("exit.front.locked")}<br />{t("exit.car")}: {car.departed ? t("exit.car.gone") : car.started ? t("exit.car.started") : car.fueled ? t("exit.car.ready") : t("exit.car.nofuel")}<br />{t("hud.escapeNeed")}: {snap.escapes}/{snap.required}</div>
            </div>
          )}
        </div>
      )}

      <div className="absolute bottom-2 left-1/2 -translate-x-1/2 text-[11px] text-stone-400">{hunter ? t("hud.controlsHunter") : t("hud.controls")}</div>
    </div>
  );
}
