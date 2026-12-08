// Terrain tile selection (pure math, no Three.js) so it can be unit tested.
//
// The terrain is a quadtree of Web-Mercator map tiles. A tile is either drawn
// itself or replaced by its four children — never both — so no two drawn tiles
// ever cover the same ground. That removes the overlapping-layer artifacts.
import { tileXY, tileGeo } from './basemaps.ts';
import { fromGeo, regionWidth, type Region } from './geography.ts';

export type TileId = { x: number; y: number; z: number };
export type Bounds = { minX: number; maxX: number; minY: number; maxY: number; size: number };

export const MAX_ZOOM = 17; // Esri World_Imagery is reliable to z17 in most places
export const ELEVATION_MAX_ZOOM = 15; // AWS Terrarium tiles stop at z15

export const tileKey = (t: TileId) => t.z + '/' + t.x + '/' + t.y;
export function parseKey(k: string): TileId {
  const [z, x, y] = k.split('/').map(Number);
  return { x, y, z };
}
export const parentOf = (t: TileId): TileId => ({ x: t.x >> 1, y: t.y >> 1, z: t.z - 1 });
export function childrenOf(t: TileId): TileId[] {
  const x = t.x * 2, y = t.y * 2, z = t.z + 1;
  return [{ x, y, z }, { x: x + 1, y, z }, { x, y: y + 1, z }, { x: x + 1, y: y + 1, z }];
}
export function isAncestor(a: TileId, b: TileId) {
  if (a.z >= b.z) return false;
  const f = 2 ** (b.z - a.z);
  return Math.floor(b.x / f) === a.x && Math.floor(b.y / f) === a.y;
}

/** World-space (x east, y south) bounding box of a tile, sampled on a 3×3 grid. */
export function tileBounds(region: Region, t: TileId): Bounds {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let j = 0; j <= 2; j++)
    for (let i = 0; i <= 2; i++) {
      const g = tileGeo(t.x + i / 2, t.y + j / 2, t.z), p = fromGeo(region, g.lat, g.lon);
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    }
  return { minX, maxX, minY, maxY, size: (maxX - minX + maxY - minY) / 2 };
}
export function intersectsCircle(b: Bounds, radius: number) {
  const dx = Math.max(b.minX, Math.min(0, b.maxX)), dy = Math.max(b.minY, Math.min(0, b.maxY));
  return Math.hypot(dx, dy) <= radius;
}

/** Root tiles are about half the region's diameter wide. */
export function rootZoom(region: Region) {
  const diameter = region.radiusMi * 1609.344 * 2;
  const circumference = 40075016.686 * Math.cos((region.lat * Math.PI) / 180);
  return Math.max(2, Math.min(12, Math.ceil(Math.log2(circumference / diameter)) + 1));
}

/** All tiles at zoom z touching a circle (world units) around the region centre. */
export function tilesInCircle(region: Region, z: number, radius: number, limit = Infinity): TileId[] {
  const n = 2 ** z, c = tileXY(region.lat, region.lon, z);
  const centre = tileBounds(region, { x: Math.floor(c.x), y: Math.floor(c.y), z });
  const reach = Math.ceil(radius / Math.max(1, centre.size)) + 1;
  const out: TileId[] = [];
  for (let dy = -reach; dy <= reach; dy++)
    for (let dx = -reach; dx <= reach; dx++) {
      const y = Math.floor(c.y) + dy;
      if (y < 0 || y >= n) continue;
      const x = (((Math.floor(c.x) + dx) % n) + n) % n;
      const t = { x, y, z };
      if (out.some((o) => o.x === x && o.y === y)) continue;
      if (intersectsCircle(tileBounds(region, t), radius)) {
        out.push(t);
        if (out.length > limit) return out;
      }
    }
  return out;
}

/** Roots cover the region plus a 60% margin so the horizon isn't empty. */
export function regionRoots(region: Region) {
  return tilesInCircle(region, rootZoom(region), (regionWidth(region) / 2) * 1.6);
}

/** Full mode: the deepest uniform zoom whose tiles over the region fit the tile budget. */
export function fullZoom(region: Region, budget: number) {
  const radius = regionWidth(region) / 2;
  let best = rootZoom(region);
  for (let z = best + 1; z <= MAX_ZOOM; z++) {
    if (tilesInCircle(region, z, radius, budget).length > budget) break;
    best = z;
  }
  return best;
}

/**
 * Distance LOD: repeatedly split the tile with the largest error until every
 * error is ≤ 1 or the tile budget is used. Returns the set of split tile keys.
 */
export function selectSplits(
  roots: TileId[], error: (t: TileId) => number, budget: number, maxZoom: number,
): Set<string> {
  const split = new Set<string>();
  const open = roots.map((t) => ({ t, e: error(t) }));
  let leaves = roots.length;
  while (open.length) {
    let best = 0;
    for (let i = 1; i < open.length; i++) if (open[i].e > open[best].e) best = i;
    const { t, e } = open[best];
    if (e <= 1 || leaves + 3 > budget) break;
    open.splice(best, 1);
    if (t.z >= maxZoom) continue;
    split.add(tileKey(t));
    leaves += 3;
    for (const c of childrenOf(t)) open.push({ t: c, e: error(c) });
  }
  return split;
}

/** Full mode splits: every tile touching the region is split down to zoom z. */
export function uniformSplits(region: Region, roots: TileId[], z: number): Set<string> {
  const split = new Set<string>(), radius = regionWidth(region) / 2;
  const visit = (t: TileId) => {
    if (t.z >= z || !intersectsCircle(tileBounds(region, t), radius)) return;
    split.add(tileKey(t));
    childrenOf(t).forEach(visit);
  };
  roots.forEach(visit);
  return split;
}

/** Every tile the current view wants loaded (roots, split tiles and their children). */
export function desiredTiles(roots: TileId[], split: Set<string>): TileId[] {
  const out: TileId[] = [];
  const visit = (t: TileId) => {
    out.push(t);
    if (split.has(tileKey(t))) childrenOf(t).forEach(visit);
  };
  roots.forEach(visit);
  return out;
}

/**
 * Which loaded tiles to draw. A split tile is only replaced once ALL four
 * children are loaded, so there are never holes and never overlaps.
 */
export function drawnTiles(roots: TileId[], split: Set<string>, loaded: (key: string) => boolean): string[] {
  const out: string[] = [];
  const visit = (t: TileId) => {
    const k = tileKey(t);
    if (split.has(k)) {
      const kids = childrenOf(t);
      if (kids.every((c) => loaded(tileKey(c)))) {
        kids.forEach(visit);
        return;
      }
    }
    if (loaded(k)) out.push(k);
  };
  roots.forEach(visit);
  return out;
}

/** Per-quality terrain settings. Every level changes something you can see. */
export function terrainProfile(quality: number) {
  const q = Math.max(1, Math.min(8, Math.round(quality))) - 1;
  return {
    // Screen pixels per imagery texel before a tile splits (lower = sharper).
    texelRatio: [2.2, 1.8, 1.5, 1.3, 1.1, 0.95, 0.8, 0.65][q],
    lodBudget: [60, 80, 100, 125, 150, 180, 220, 260][q], // extra tiles drawn in Distance LOD (on top of the base tiles)
    fullBudget: [40, 70, 110, 160, 220, 300, 400, 520][q], // tiles drawn in Full region
    anisotropy: [1, 2, 4, 4, 8, 8, 16, 16][q],
  };
}
