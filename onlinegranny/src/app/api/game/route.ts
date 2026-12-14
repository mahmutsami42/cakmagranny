import { getRegistry } from "@/server/game/rooms";
import type { ReqEnvelope } from "@/shared/protocol";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Single authoritative game endpoint. The client sends movement commands / action requests and
// receives role-filtered snapshots + reliable events. Transport is isolated in src/network/client.ts
// so it can be swapped for a WebSocket / Colyseus transport (see README).
export async function POST(req: Request) {
  let body: ReqEnvelope;
  try {
    body = (await req.json()) as ReqEnvelope;
  } catch {
    return Response.json({ ok: false, err: "err.denied" }, { status: 400 });
  }
  if (!body || typeof body.a !== "string") return Response.json({ ok: false, err: "err.denied" }, { status: 400 });
  try {
    const res = getRegistry().handle(body);
    return Response.json(res, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("game error", e);
    return Response.json({ ok: false, err: "err.denied" }, { status: 500 });
  }
}
