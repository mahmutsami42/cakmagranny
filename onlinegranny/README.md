# HOLLOW HOUSE: SON ÇIKIŞ (THE LAST EXIT)

A 4-player, real-time, first-person **3D** asymmetric horror escape game that runs in the browser.
Classic (3 survivors vs 1 hunter) and Double Hunt (2 vs 2). The UI is **Turkish** by default
(`src/shared/i18n.ts` holds every string, so an English table can be added later).
No microphone, no voice chat – team communication is a visual ping wheel only.

> Türkçe özet: `npm install && npm run dev`, tarayıcıda `http://localhost:3000` aç, oda kur, kodu arkadaşlarına ver
> (veya başka sekmelerden katıl). Tek başına denemek için kurucu "Test botu ekle" düğmesini kullanabilir.

## Quick start

```bash
npm install
npm run dev          # http://localhost:3000  (game client + authoritative game server in ONE Node process)
npm run test         # vitest: rules, map connectivity, match simulation, lobby (37 tests)
npm run typecheck
npm run build && npm run start   # production
```

**Playing with several tabs / devices**

1. Open `http://localhost:3000` in tab A, type a name, press **Özel Oda Kur**. A 5-character room code appears.
2. In tabs B/C/D (or other devices on your LAN: `http://<your-ip>:3000`) press **Koda Katıl**, type the code.
3. Everybody presses **Hazırım**. When all 4 seats are filled and ready, a 5 s countdown starts the match.
4. Solo testing: the host can press **Test botu ekle** (private rooms). Bots are *motionless filler players* – they are
   ready-by-default and exist only so a match can be started alone. They have no AI.
5. **Hızlı Eşleşme** puts you in the first public room with a free seat (settings are fixed there).

Pointer lock needs a click on the game canvas. `Esc` releases the mouse and shows the menu – **the online match never pauses**.

## Controls

| Key | Action |
|---|---|
| WASD / mouse | move / look |
| Shift + WASD | stealth walk – exactly 50 % speed, no footstep sounds/map pings |
| E | interact (doors, pick up, hide / leave, passages, exits, car, disarm; hunter: search hiding spot) |
| Q | use bonus item (survivor) |
| X | drop last objective item |
| T | place trap (hunter) |
| Left click | attack (hunter) |
| G (hold) | ping wheel – move the mouse, release to send (team only) |
| Tab | map (hunter: temporary noise markers per floor; survivor: layout + objectives only) |
| F | flashlight |
| Esc | menu/settings (match continues) |

## What is implemented

* Lobby: 4-seat roster, ready states, host settings (mode, lives 1–5, hunter selection), room codes, quick match,
  countdown, rematch. Hunter selection: **Random** (avoids repeating the previous hunter when possible), **Volunteer**
  (random fill if too few), **Host picks** (private rooms only).
* Match rules (all server side, 20 Hz tick): 8 min, 15 s head start (hunters can't move/attack/trap), lives, 15 s respawn
  with 2 s protection at a randomised safe spawn, items dropped near the catch point, elimination + restricted
  spectating (you can only follow a living teammate, and see what that teammate may see), win conditions
  (classic ≥2 escapes, double ≥1; hunters win on timer or when the requirement becomes impossible), results screen.
* Map (`src/shared/map.ts`): ground floor (hall, living room, study, dining, kitchen, pantry, laundry, garage, main + service
  stairs), upper floor (3 bedrooms, bath, landing, loft, attic stairs), basement (workshop, hub, boiler, storage, two loops),
  garden, shed, tall grass / gravel / wet soil / wood / broken-glass surfaces, fence and forest boundary.
  Survivor-only passages: pantry↔storage **crawlspace**, upper bath→boiler **laundry chute** (one way, loud),
  study↔attic **bookshelf**. They are server-validated timed teleports with a travel animation; hunters cannot use them
  and the entrances are not walkable geometry, so collision exploits are impossible.
* Two escape routes: **front door** (bolt cutters for the chain → key; loud) and **garage car** (fuel can → car key;
  loud engine, door opens, car drives away). Items spawn at random predefined spots (4 distinct rooms, ≥ 2 floors); a test
  proves all spawn points are reachable. Inventory: 2 objective items + 1 bonus, droppable/shareable.
* Noise system: server-side sound events (surface-dependent footsteps, doors, chain, glass, chute, items, traps…).
  Hunters get **private temporary map markers** (fading in 2–3 s, per floor, approximate, no names, never live positions).
  Survivors never receive hunter map data. Snapshots are visibility-filtered (range + line of sight); hidden players are not sent.
* Bonus items: **Freeze** (2 s) and **Flash** (5 s blind; sound stays fully spatial and a soft bell cue points to the nearest
  exit – never to a player); range/LOS/possession checked on the server; 8 s control immunity.
* Traps: shared 20 s cooldown, max 3 active, 60 s expiry, no placing on spawns/exits/passage mouths, placement preview,
  50 % slow for 5 s that never stacks, 3 s disarm (noisy).
* Hiding: wardrobes and under-bed spots with enter/exit animation (camera move + door animation), hunters can search them.
* Graphics: procedural PBR-style materials (colour + generated normal maps), merged static geometry per floor, instanced
  forest/grass, pooled dynamic lights, flickering lamps, rain (outdoors only), dust, fog, moon/stars, bloom, thunder,
  low/medium/high quality presets, floor-based culling.
* Audio: WebAudio synthesis, HRTF 3D positioning, distance roll-off, wall occlusion (low-pass + attenuation), rain/wind/drone
  ambience, master/music/SFX/ambience sliders. Audio starts only after a click (autoplay policy). Optional captions.
* Accessibility: reduced camera motion, reduced screen effects, captions with direction arrows, scalable layout.

## Architecture (and honest deviations from the brief)

```
src/shared/      constants, protocol types, map definition, collision/movement, pure rules, i18n   (used by client AND server)
src/server/game/ match.ts (authoritative simulation), rooms.ts (lobby, codes, countdown, reconnect)
src/app/api/game POST endpoint (Next.js route handler) – the only network entry point
src/client/      network/ (transport), audio/, game/ (three.js engine, world, avatars, textures), ui/ (React)
tests/           vitest suites
public/assets/   manifest.json + replaceable licensed assets
```

The project template for this environment is **Next.js + React + Postgres**, and the platform runs a single HTTP server.
Therefore, instead of the requested Vite + Colyseus + Rapier monorepo:

* **Server**: the authoritative game server lives in the same Node process as Next.js (`src/server/game`, singleton on
  `globalThis`, 20 Hz `setInterval` tick). It requires a **persistent Node process** (`next start`, Docker, Fly.io, Railway,
  Render, a VPS…). It will **not** work on serverless/edge hosts because room state is in memory.
* **Transport**: the client batches movement commands/actions into a `POST /api/game` roughly every 55 ms and receives a
  role-filtered snapshot + reliable events (acked by sequence number). It uses client-side prediction with server
  reconciliation and snapshot interpolation. All of this is isolated in `src/client/network/client.ts`; swapping in a
  WebSocket/Colyseus transport only means replacing that file and the route handler – `Match` is transport agnostic.
  HTTP polling has more latency than WebSockets; it is fine for LAN/regional play but a WebSocket transport is the recommended
  upgrade for production.
* **Physics**: movement/collision is a small deterministic circle-vs-AABB solver with ramps (`shared/collision.ts`), shared by
  server and client prediction, rather than Rapier. It is cheap, exact on both sides and fully unit tested.
* **Tests**: vitest (`npm run test`).

### Known limitations

* The visuals are **procedural** (textures generated at runtime, furniture assembled from boxes/cylinders). They are
  atmospheric but not photorealistic. No ambient-occlusion pass is included (restraint for browser performance); contact
  shadows come from the pooled lights/moon shadow on *High*.
* Characters are an **animated procedural fallback avatar** (walk/stealth/attack/stun/blind/door/pickup/trap/hide/respawn).
  A rigged GLB can replace it, see below. Own hands/body are not drawn in first person.
* Bots are idle filler players only.
* I could not run a real GPU browser in the build sandbox, so rendering was verified by type-check/build/tests, not by eye.
  Expect to tune light intensities (`engine.ts` → `intensity * 7`, flashlight) to taste.
* Room state is lost if the server restarts; there are no accounts or persistence.

## Deployment

The game needs **two things**: a static/Next front-end and a **persistent Node.js server with HTTPS/WSS** – uploading static HTML
alone does not give you an online game.

1. *Simplest*: deploy the whole repo to any Node host (`npm ci && npm run build && npm run start`, port `3000`) behind HTTPS.
   Client and game server are then same-origin and no configuration is needed. Make sure the host keeps one instance
   (rooms are in memory) and does not scale to zero.
2. *Static client + separate server*: run the same repo on the Node host as the API server. Build the client for a static host
   with `NEXT_PUBLIC_GAME_API_URL=https://game.example.com/api/game npm run build` and serve the `.next`/exported output from
   your static host; add CORS headers to `/api/game` on the server (e.g. in `next.config.ts` `headers()`).
   Always use **HTTPS** (and **WSS** if you swap in a WebSocket transport).
3. No secrets are required. `.env.example` lists the optional `NEXT_PUBLIC_GAME_API_URL` and the template `DATABASE_URL`
   (only used by `/api/health`).

## Adding / replacing licensed assets

Everything runs without asset files. To override, copy files into `public/assets/` and list them in
`public/assets/manifest.json` (unknown/missing files are ignored – the game never fails because of an asset):

```json
{
  "audio":    { "door_open": "audio/door_open.ogg", "step_wood": "audio/step_wood.ogg" },
  "models":   { "survivor": "models/survivor.glb", "hunter": "models/hunter.glb" },
  "textures": { "planks": { "map": "textures/planks_diff.jpg", "normal": "textures/planks_nor.jpg" } }
}
```

* **Audio keys** are the `SoundId`s in `src/shared/protocol.ts` (+ `bell`, `heartbeat`, `thunder`). Use only original or
  redistributable recordings (CC0 / CC-BY with credit).
* **Models**: rigged GLB with animation clips whose names contain `idle`, `walk`, `sneak`/`crouch`, `attack`, `stun`/`hit`,
  `blind`, `door`, `pickup`, `trap`, `hide` (see `createGlbAvatar` in `src/client/game/avatar.ts`). Avatar code is separate from
  game logic.
* **Textures** keys: `planks siding wallpaper plaster concrete tile grass gravel soil metal fabric bark roof carpet dark`.
* Record every external asset (author, license, URL) in `public/assets/CREDITS.md`.
  No third-party assets are shipped in this repository.
