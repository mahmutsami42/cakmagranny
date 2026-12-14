"use client";
import { RAMPS, ROOMS } from "@/shared/map";
import { BOUNDS } from "@/shared/map";
import { CAR_POS, FRONT_EXIT } from "@/shared/constants";
import type { NoiseMarker, Role } from "@/shared/protocol";
import { t } from "@/shared/i18n";

const OX = 26, OZ = 20, S = 10;
const FLOORS = [-1, 0, 1, 2];

interface Props {
  role: Role;
  markers: NoiseMarker[];
  you: { x: number; z: number; y: number; yaw: number };
  mode: "full" | "mini";
}

function Floor({ level, role, markers, you, mini }: { level: number; role: Role; markers: NoiseMarker[]; you: Props["you"]; mini: boolean }) {
  const rooms = ROOMS.filter((r) => r.level === level);
  const myLevel = Math.round(you.y / 3.2);
  const x = (v: number) => (v + OX) * S, z = (v: number) => (v + OZ) * S;
  return (
    <div className="min-w-0">
      {!mini && <div className="mb-1 text-center text-xs font-semibold tracking-widest text-amber-200/80">{t(`hud.floor.${level}`)}</div>}
      <svg viewBox={`0 0 ${(OX * 2) * S} ${(OZ * 2) * S}`} className="w-full rounded border border-white/15 bg-black/55">
        {level === 0 && <rect x={x(BOUNDS.x0)} y={z(BOUNDS.z0)} width={(BOUNDS.x1 - BOUNDS.x0) * S} height={(BOUNDS.z1 - BOUNDS.z0) * S} fill="#0f1c12" stroke="#2f4a33" strokeDasharray="6 4" />}
        {level === 0 && !mini && <text x={x(-23)} y={z(16.5)} fontSize="11" fill="#5d8a64">{t("room.garden")}</text>}
        {rooms.map((r) => (
          <g key={r.id}>
            <rect x={x(r.x0)} y={z(r.z0)} width={(r.x1 - r.x0) * S} height={(r.z1 - r.z0) * S} fill="#1c1a17" stroke="#b8a888" strokeWidth={1.5} />
            {!mini && <text x={x((r.x0 + r.x1) / 2)} y={z((r.z0 + r.z1) / 2)} fontSize="9" textAnchor="middle" fill="#a89c84">{t(`room.${r.id}`)}</text>}
          </g>
        ))}
        {RAMPS.filter((r) => Math.min(r.yA, r.yB) <= level * 3.2 + 0.1 && Math.max(r.yA, r.yB) >= level * 3.2 - 0.1).map((r) => (
          <rect key={r.id} x={x(r.x0)} y={z(r.z0)} width={(r.x1 - r.x0) * S} height={(r.z1 - r.z0) * S} fill="none" stroke="#c9a24a" strokeDasharray="3 2" />
        ))}
        {level === 0 && (
          <>
            <rect x={x(FRONT_EXIT.x - 1)} y={z(9) - 4} width={2 * S} height={8} fill="#c9a24a" />
            <rect x={x(13.9)} y={z(CAR_POS.z - 1.5)} width={8} height={3 * S} fill="#4aa0c9" />
          </>
        )}
        {role === "hunter" && markers.filter((m) => m.level === level).map((m) => (
          <g key={m.id} style={{ animation: `noiseFade ${m.ttl}s linear ${-m.age}s forwards` }}>
            <circle cx={x(m.x)} cy={z(m.z)} r={Math.max(7, m.r * S * 0.9)} fill="rgba(255,60,40,0.28)" stroke="#ff5a3c" strokeWidth={2} />
            <circle cx={x(m.x)} cy={z(m.z)} r={4} fill="#ff5a3c" />
          </g>
        ))}
        {myLevel === level && (
          <g transform={`translate(${x(you.x)} ${z(you.z)}) rotate(${(-you.yaw * 180) / Math.PI})`}>
            <polygon points="0,-9 6,7 -6,7" fill="#ffffff" stroke="#000" strokeWidth={1} />
          </g>
        )}
      </svg>
    </div>
  );
}

export default function MapView({ role, markers, you, mode }: Props) {
  if (mode === "mini") {
    const level = Math.max(-1, Math.min(2, Math.round(you.y / 3.2)));
    return <Floor level={level} role={role} markers={markers} you={you} mini />;
  }
  return (
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      {FLOORS.map((l) => <Floor key={l} level={l} role={role} markers={markers} you={you} mini={false} />)}
    </div>
  );
}
