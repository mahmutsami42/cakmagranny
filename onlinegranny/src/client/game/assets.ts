// Asset pipeline entry point. The game ALWAYS works with procedural fallbacks; to use licensed
// assets list them in public/assets/manifest.json (see public/assets/README.md). Missing or
// broken files are ignored, so the game can never fail to launch because of an asset.
export interface AssetManifest {
  audio: Record<string, string>;
  models: Record<string, string>;
  textures: Record<string, { map?: string; normal?: string }>;
}

let manifest: AssetManifest = { audio: {}, models: {}, textures: {} };

export async function loadAssetManifest(): Promise<AssetManifest> {
  try {
    const res = await fetch("/assets/manifest.json", { cache: "no-store" });
    if (res.ok) manifest = { ...manifest, ...(await res.json()) };
  } catch { /* optional */ }
  return manifest;
}
export const getManifest = () => manifest;
