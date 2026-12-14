"use client";
import { useEffect, useReducer, useState } from "react";
import { t } from "@/shared/i18n";
import type { HunterPick, LobbyPlayer, LobbyState, Mode } from "@/shared/protocol";
import { audio } from "../audio/audio";
import { gameClient } from "../network/client";
import { loadSettings } from "../settings";
import GameView from "./GameView";
import SettingsPanel from "./SettingsPanel";

const btn = "rounded border px-4 py-3 text-left font-semibold tracking-wide transition disabled:opacity-40";
const primary = `${btn} border-amber-600 bg-amber-800/70 text-amber-50 hover:bg-amber-700`;
const ghost = `${btn} border-stone-600 bg-stone-900/70 text-stone-200 hover:bg-stone-800`;

function Shell({ children, footer }: { children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <div className="menu-bg relative flex h-full min-h-screen w-full flex-col items-center overflow-y-auto px-4 py-8 text-stone-100">
      <div className="rain-css pointer-events-none absolute inset-0" />
      <div className="relative z-10 flex w-full flex-1 flex-col items-center">{children}</div>
      {footer}
    </div>
  );
}

function Title() {
  return (
    <div className="mb-8 text-center">
      <h1 className="title-flicker text-5xl font-black tracking-[0.18em] text-amber-100 sm:text-7xl">{t("app.title")}</h1>
      <div className="mt-1 text-xl tracking-[0.5em] text-red-500 sm:text-2xl">{t("app.subtitle")}</div>
    </div>
  );
}

export default function GameApp() {
  const [, force] = useReducer((n: number) => n + 1, 0);
  const [screen, setScreen] = useState<"menu" | "join">("menu");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [howto, setHowto] = useState(false);
  const [restoring, setRestoring] = useState(true);

  useEffect(() => {
    loadSettings();
    setName(localStorage.getItem("hollow.name") ?? "");
    const off = gameClient.subscribe(force);
    void gameClient.tryRestore().finally(() => setRestoring(false));
    return () => { off(); };
  }, []);

  const lobby = gameClient.lobby;
  const session = gameClient.session;

  const enter = async (kind: "create" | "join" | "quick") => {
    const nm = name.trim();
    if (!nm) { setErr(t("err.badName")); return; }
    localStorage.setItem("hollow.name", nm);
    setBusy(true); setErr("");
    await audio.init(); // user gesture: safe to start audio now
    const r = kind === "create" ? await gameClient.request({ a: "create", name: nm, isPrivate: true })
      : kind === "quick" ? await gameClient.request({ a: "quick", name: nm })
      : await gameClient.request({ a: "join", code: code.trim().toUpperCase(), name: nm });
    setBusy(false);
    if (!r.ok) setErr(t(r.err ?? "err.denied")); else gameClient.start();
  };
  const leave = async () => { await gameClient.leave(); setScreen("menu"); };

  if (restoring) return <Shell><div className="mt-40 text-stone-400">{t("common.connecting")}</div></Shell>;

  if (session && lobby) {
    if (lobby.phase === "playing") return <GameView onLeave={leave} />;
    if (lobby.phase === "ended" && lobby.result) return <Results lobby={lobby} meId={session.pid} onLeave={leave} />;
    return <Lobby lobby={lobby} meId={session.pid} onLeave={leave} onSettings={() => setSettingsOpen(true)} settingsOpen={settingsOpen} closeSettings={() => setSettingsOpen(false)} />;
  }

  return (
    <Shell footer={screen === "menu" ? <div className="relative z-10 mt-8 pb-2 text-center text-sm tracking-widest text-stone-500">{t("menu.credit")}</div> : undefined}>
      <Title />
      <div className="w-full max-w-md space-y-3">
        <p className="text-center text-sm text-stone-400">{t("menu.tagline")}</p>
        <label className="block text-sm text-stone-300">{t("menu.name")}
          <input value={name} maxLength={16} onChange={(e) => setName(e.target.value)} placeholder={t("menu.namePlaceholder")} className="mt-1 w-full rounded border border-stone-600 bg-black/60 px-3 py-2 text-lg text-white outline-none focus:border-amber-500" />
        </label>
        {screen === "menu" ? (
          <div className="grid gap-2">
            <button disabled={busy} className={primary} onClick={() => enter("create")}>▶ {t("menu.create")}</button>
            <button disabled={busy} className={ghost} onClick={() => { setScreen("join"); setErr(""); }}>⌨ {t("menu.join")}</button>
            <button disabled={busy} className={ghost} onClick={() => enter("quick")}>⚡ {t("menu.quick")}</button>
            <div className="grid grid-cols-2 gap-2">
              <button className={ghost} onClick={() => setSettingsOpen(true)}>⚙ {t("menu.settings")}</button>
              <button className={ghost} onClick={() => setHowto(true)}>? {t("menu.howto")}</button>
            </div>
          </div>
        ) : (
          <div className="grid gap-2">
            <label className="block text-sm text-stone-300">{t("join.code")}
              <input value={code} maxLength={5} onChange={(e) => setCode(e.target.value.toUpperCase())} onKeyDown={(e) => { if (e.key === "Enter") void enter("join"); }} placeholder="ABCDE" className="mt-1 w-full rounded border border-stone-600 bg-black/60 px-3 py-2 text-center font-mono text-3xl tracking-[0.4em] text-white outline-none focus:border-amber-500" />
            </label>
            <button disabled={busy || code.trim().length < 5} className={primary} onClick={() => enter("join")}>{t("join.go")}</button>
            <button className={ghost} onClick={() => { setScreen("menu"); setErr(""); }}>{t("common.back")}</button>
          </div>
        )}
        {err && <div className="rounded border border-red-800 bg-red-950/70 px-3 py-2 text-sm text-red-200">{err}</div>}
        <p className="text-center text-xs text-stone-500">🎧 {t("menu.noMic")}</p>
      </div>
      {settingsOpen && <SettingsPanel onClose={() => setSettingsOpen(false)} />}
      {howto && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/80 p-4" onClick={() => setHowto(false)}>
          <div className="max-w-lg space-y-3 rounded-lg border border-amber-900/50 bg-stone-950 p-6 text-sm text-stone-200" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-2xl font-bold text-amber-100">{t("how.title")}</h2>
            <p>{t("how.survivor")}</p><p>{t("how.hunter")}</p><p>{t("how.bonus")}</p><p className="text-stone-400">{t("lobby.rules.common")}</p>
            <button onClick={() => setHowto(false)} className="w-full rounded bg-amber-700 py-2 font-semibold">{t("common.close")}</button>
          </div>
        </div>
      )}
    </Shell>
  );
}

// ------------------------------------------------------------------ lobby
function Lobby({ lobby, meId, onLeave, onSettings, settingsOpen, closeSettings }: { lobby: LobbyState; meId: string; onLeave: () => void; onSettings: () => void; settingsOpen: boolean; closeSettings: () => void }) {
  const me = lobby.players.find((p) => p.id === meId);
  const isHost = lobby.hostId === meId;
  const s = lobby.settings;
  const [copied, setCopied] = useState(false);
  const [msg, setMsg] = useState("");
  const req = async (r: Parameters<typeof gameClient.request>[0]) => { const res = await gameClient.request(r); setMsg(res.ok ? "" : t(res.err ?? "err.denied")); };
  const canEdit = isHost && s.isPrivate && lobby.phase === "lobby";
  const slots: (LobbyPlayer | null)[] = [0, 1, 2, 3].map((i) => lobby.players[i] ?? null);
  const hunters = s.mode === "classic" ? 1 : 2;
  return (
    <Shell>
      <Title />
      <div className="grid w-full max-w-5xl gap-4 lg:grid-cols-[1.2fr_1fr]">
        <section className="rounded-lg border border-stone-700 bg-black/60 p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div><div className="text-xs uppercase tracking-widest text-stone-400">{t("lobby.title")}</div>
              <div className="font-mono text-4xl font-bold tracking-[0.3em] text-amber-200">{lobby.code}</div></div>
            <button className={ghost} onClick={() => { void navigator.clipboard?.writeText(lobby.code); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? t("common.copied") : t("common.copy")}</button>
          </div>
          <div className="mb-2 text-xs uppercase tracking-widest text-stone-400">{t("lobby.roster")} ({lobby.players.length}/4)</div>
          <div className="grid gap-2">
            {slots.map((p, i) => p ? (
              <div key={p.id} className={`flex flex-wrap items-center gap-2 rounded border px-3 py-2 ${p.id === meId ? "border-amber-600 bg-amber-950/30" : "border-stone-700 bg-stone-900/60"}`}>
                <span className="text-lg font-semibold">{p.name}</span>
                {p.isHost && <span className="rounded bg-amber-800 px-2 text-xs">{t("lobby.host")}</span>}
                {p.bot && <span className="rounded bg-stone-700 px-2 text-xs">{t("lobby.bot")}</span>}
                {p.volunteer && <span className="rounded bg-red-900 px-2 text-xs">🔪 {t("lobby.volunteer")}</span>}
                {p.hostPick && <span className="rounded bg-red-700 px-2 text-xs">{t("lobby.hostPicked")}</span>}
                {!p.connected && <span className="text-xs text-stone-500">{t("lobby.offline")}</span>}
                <span className={`ml-auto rounded px-2 py-0.5 text-xs font-bold ${p.ready ? "bg-emerald-800 text-emerald-100" : "bg-stone-700 text-stone-300"}`}>{p.ready ? t("lobby.readyBadge") : t("lobby.waitingBadge")}</span>
                {canEdit && s.hunterPick === "host" && <button className="rounded border border-red-700 px-2 text-xs hover:bg-red-900" onClick={() => req({ a: "hostPick", targetId: p.id, value: !p.hostPick })}>{t("lobby.hostPick")}</button>}
                {canEdit && p.bot && <button className="rounded border border-stone-600 px-2 text-xs hover:bg-stone-800" onClick={() => req({ a: "removeBot", targetId: p.id })}>{t("lobby.removeBot")}</button>}
              </div>
            ) : (
              <div key={`e${i}`} className="rounded border border-dashed border-stone-700 px-3 py-3 text-stone-500">{t("lobby.empty")}</div>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <button className={me?.ready ? ghost : primary} disabled={lobby.phase !== "lobby"} onClick={() => req({ a: "ready", ready: !me?.ready })}>{me?.ready ? t("lobby.notReady") : t("lobby.ready")}</button>
            {s.hunterPick === "volunteer" && lobby.phase === "lobby" && (
              <button className={me?.volunteer ? primary : ghost} onClick={() => req({ a: "volunteer", value: !me?.volunteer })}>🔪 {t("lobby.volunteer")}</button>
            )}
            {canEdit && lobby.players.length < 4 && <button className={ghost} onClick={() => req({ a: "addBot" })}>🤖 {t("lobby.addBot")}</button>}
            <button className={ghost} onClick={onSettings}>⚙</button>
            <button className={`${ghost} ml-auto text-red-300`} onClick={onLeave}>{t("common.leave")}</button>
          </div>
          {canEdit && <p className="mt-2 text-xs text-stone-500">{t("lobby.botNote")}</p>}
          {lobby.startBlock && lobby.phase === "lobby" && <p className="mt-3 text-sm text-amber-300">⏳ {t(lobby.startBlock)}</p>}
          {msg && <p className="mt-2 text-sm text-red-300">{msg}</p>}
        </section>

        <section className="space-y-4">
          <div className="rounded-lg border border-stone-700 bg-black/60 p-5">
            <h3 className="mb-3 text-xs uppercase tracking-widest text-stone-400">{t("lobby.settings")}</h3>
            <div className="space-y-3 text-sm">
              <div>
                <div className="mb-1 text-stone-300">{t("lobby.mode")}</div>
                <div className="grid gap-1">
                  {(["classic", "double"] as Mode[]).map((m) => (
                    <button key={m} disabled={!canEdit} onClick={() => req({ a: "settings", mode: m })} className={`rounded border px-3 py-2 text-left ${s.mode === m ? "border-amber-500 bg-amber-900/40" : "border-stone-700"} ${canEdit ? "hover:bg-stone-800" : "opacity-80"}`}>{t(`lobby.mode.${m}`)}</button>
                  ))}
                </div>
              </div>
              <div>
                <div className="mb-1 text-stone-300">{t("lobby.lives")}: <b className="text-amber-200">{s.lives}</b></div>
                <div className="flex gap-1">{[1, 2, 3, 4, 5].map((n) => (
                  <button key={n} disabled={!canEdit} onClick={() => req({ a: "settings", lives: n })} className={`h-9 w-9 rounded border ${s.lives === n ? "border-amber-500 bg-amber-900/40" : "border-stone-700"} ${canEdit ? "hover:bg-stone-800" : ""}`}>{n}</button>))}</div>
              </div>
              <div>
                <div className="mb-1 text-stone-300">{t("lobby.hunterPick")}</div>
                <div className="flex flex-wrap gap-1">{(["random", "volunteer", "host"] as HunterPick[]).map((h) => (
                  <button key={h} disabled={!canEdit || (h === "host" && !s.isPrivate)} onClick={() => req({ a: "settings", hunterPick: h })} className={`rounded border px-3 py-1.5 ${s.hunterPick === h ? "border-amber-500 bg-amber-900/40" : "border-stone-700"} ${canEdit ? "hover:bg-stone-800" : ""}`}>{t(`lobby.pick.${h}`)}</button>))}</div>
                {s.hunterPick === "host" && <p className="mt-1 text-xs text-stone-400">{t("lobby.hostPick")}: {hunters}</p>}
              </div>
              {!s.isPrivate && <p className="text-xs text-stone-500">{t("lobby.quickNote")}</p>}
            </div>
          </div>
          <div className="rounded-lg border border-stone-700 bg-black/60 p-5 text-sm text-stone-300">
            <h3 className="mb-2 text-xs uppercase tracking-widest text-stone-400">{t("lobby.rules")}</h3>
            <p className="mb-2 font-semibold text-amber-100">{t(`lobby.mode.${s.mode}`)}</p>
            <p>{t(`lobby.rules.${s.mode}`)}</p>
            <p className="mt-2 text-stone-400">{t("lobby.rules.common")}</p>
          </div>
        </section>
      </div>
      {lobby.phase === "countdown" && lobby.countdown !== null && (
        <div className="fixed inset-0 z-40 grid place-items-center bg-black/75">
          <div className="text-center"><div className="text-xl tracking-widest text-stone-300">{t("lobby.countdown")}</div><div className="text-9xl font-black text-red-500">{Math.ceil(lobby.countdown)}</div></div>
        </div>
      )}
      {settingsOpen && <SettingsPanel onClose={closeSettings} />}
    </Shell>
  );
}

// ------------------------------------------------------------------ results
function Results({ lobby, meId, onLeave }: { lobby: LobbyState; meId: string; onLeave: () => void }) {
  const r = lobby.result!;
  const me = r.players.find((p) => p.id === meId);
  const iWon = me ? (me.role === "survivor") === (r.winner === "survivors") : false;
  const votes = lobby.players.filter((p) => p.wantsRematch && !p.bot).length;
  const humans = lobby.players.filter((p) => !p.bot).length;
  const meVoted = lobby.players.find((p) => p.id === meId)?.wantsRematch;
  return (
    <Shell>
      <div className="mt-8 w-full max-w-2xl rounded-lg border border-stone-700 bg-black/70 p-6 text-center">
        <div className="text-sm tracking-[0.4em] text-stone-400">{t("res.title")}</div>
        <h2 className={`mt-2 text-4xl font-black tracking-widest ${r.winner === "survivors" ? "text-emerald-400" : "text-red-500"}`}>{t(r.winner === "survivors" ? "res.survivorsWin" : "res.huntersWin")}</h2>
        <p className="mt-2 text-stone-300">{t(`res.reason.${r.reason}`)} ({t("res.required")}: {r.required})</p>
        <p className={`mt-1 text-lg ${iWon ? "text-amber-300" : "text-stone-500"}`}>{iWon ? "★" : "☠"}</p>
        <table className="mt-4 w-full text-left text-sm">
          <thead className="text-xs uppercase text-stone-500"><tr><th className="py-1">Oyuncu</th><th>Rol</th><th>Durum</th><th>Can</th></tr></thead>
          <tbody>
            {r.players.map((p) => (
              <tr key={p.id} className={`border-t border-stone-800 ${p.id === meId ? "text-amber-200" : ""}`}>
                <td className="py-1.5">{p.name}</td><td>{t(`role.${p.role}`)}</td>
                <td>{p.role === "hunter" ? t("res.hunter") : p.state === "escaped" ? `✔ ${t("res.escaped")} (${t(`res.via.${p.escapedVia ?? "front"}`)})` : p.state === "eliminated" ? `☠ ${t("res.eliminated")}` : t("res.stillIn")}</td>
                <td>{p.role === "survivor" ? "❤".repeat(p.lives) || "—" : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <button className={primary} disabled={meVoted && lobby.hostId !== meId} onClick={() => gameClient.request({ a: "rematch" })}>↻ {t("res.rematch")} ({votes}/{humans})</button>
          <button className={ghost} onClick={onLeave}>{t("res.menu")}</button>
        </div>
        {meVoted && <p className="mt-2 text-xs text-stone-500">{t("lobby.rematchWait")}…</p>}
      </div>
    </Shell>
  );
}
