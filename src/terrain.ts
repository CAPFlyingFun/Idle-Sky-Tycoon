import * as THREE from 'three';
import { loadMapImage } from './map-tiles';
import { tileGeo, type MapStyle } from './basemaps';
export { tileXY, tileGeo } from './basemaps';
import { fromGeo, type Region } from './geography';
import {
  type GroundStyle, usesImagery, groundUniforms, GROUND_VERTEX, GROUND_VERTEX_MAIN, GROUND_FRAGMENT, GROUND_FRAGMENT_MAIN,
} from './ground-style';
import {
  type TileId, type Bounds, tileKey, parentOf, regionRoots, fullZoom, selectSplits,
  uniformSplits, desiredTiles, drawnTiles, terrainProfile, tileBounds, MAX_ZOOM, ELEVATION_MAX_ZOOM,
} from './terrain-lod';

// Terrarium RGB decoding and Mercator projection adapted from Visual Sensor Studio.
export function decodeHeight(r: number, g: number, b: number) {
  return r * 256 + g + b / 256 - 32768;
}

const FADE_MS = 5000; // visual sharpening time when a tile replaces its parent
const MAX_REQUESTS = 6;

type Fade = {
  mix: { value: number };
  parentMap: { value: THREE.Texture | null };
  parentOffset: { value: THREE.Vector2 };
  parentScale: { value: number };
  heightMap: { value: THREE.DataTexture | null }; // smooth per-pixel heights for painting
};
const HEIGHT_RES = 128; // height-map cells per tile side (texture is HEIGHT_RES + 1 samples)
type Entry = {
  tile: TileId;
  mesh: THREE.Mesh;
  n: number; // grid cells per side
  heights: Float32Array; // (n+1)² heights in metres, used to morph children
  maxHeight: number;
  fade: Fade;
  shownAt: number; // -1 until first drawn
  usedAt: number;
};

// Shared shader patch: geometry morphs from the parent's surface and imagery
// cross-fades from the parent's texture, so detail sharpens instead of popping.
// The chosen ground style (ground-style.ts) then paints or details the colour.
function morphShader(mat: THREE.MeshStandardMaterial, fade: Fade, style: GroundStyle, anisotropy: number) {
  const defines: Record<string, string> = {};
  if (style === 'textures') defines.GROUND_TEXTURES = '';
  if (style === 'colours') defines.GROUND_COLOURS = '';
  if (style === 'detail') defines.GROUND_DETAIL = '';
  if (style !== 'satellite') defines.GROUND_HEIGHTMAP = '';
  Object.assign(mat, { defines }); // material defines pick the ground style's shader path
  const ground = groundUniforms(style, anisotropy);
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, ground, {
      uMix: fade.mix, uParentMap: fade.parentMap, uParentOffset: fade.parentOffset, uParentScale: fade.parentScale,
      uHeightMap: fade.heightMap,
    });
    shader.vertexShader = 'attribute float parentY;\nuniform float uMix;' + GROUND_VERTEX + '\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\ntransformed.y = mix(parentY, transformed.y, uMix);' + GROUND_VERTEX_MAIN);
    shader.fragmentShader =
      'uniform float uMix; uniform sampler2D uParentMap; uniform vec2 uParentOffset; uniform float uParentScale;\n' +
      GROUND_FRAGMENT + '\n' +
      shader.fragmentShader.replace('#include <map_fragment>', `#ifdef USE_MAP
  vec4 fine = texture2D(map, vMapUv);
  vec4 coarse = texture2D(uParentMap, uParentOffset + vMapUv * uParentScale);
  diffuseColor *= mix(coarse, fine, uMix);
#endif` + GROUND_FRAGMENT_MAIN);
  };
  mat.customProgramCacheKey = () => 'terrain-morph-2-' + style;
}

export class Terrain {
  readonly group = new THREE.Group();
  private entries = new Map<string, Entry>();
  private pending = new Map<string, AbortController>();
  private failed = new Map<string, number>();
  private elevation = new Map<string, Promise<Float32Array>>(); // decoded 256² Terrarium tiles
  private bounds = new Map<string, Bounds>();
  private queue: TileId[] = [];
  private roots: TileId[] = [];
  private split = new Set<string>();
  private desired = new Set<string>();
  private drawn: string[] = [];
  private drawDirty = true;
  private generation = 0;
  private last = -Infinity;
  private region: Region;
  private style: MapStyle = 'auto';
  private quality = 1;
  private full = false;
  private flat = false;
  private ground: GroundStyle = 'satellite';
  private maxAnisotropy = 1;
  private frustum = new THREE.Frustum();
  private box = new THREE.Box3();
  private matrix = new THREE.Matrix4();

  constructor(region: Region) {
    this.region = { ...region };
  }
  get loading() {
    return this.pending.size + this.queue.length > 0;
  }
  setMaxAnisotropy(value: number) {
    this.maxAnisotropy = Math.max(1, value);
  }
  setQuality(q: number) {
    if (q === this.quality) return;
    this.quality = q;
    this.last = -Infinity;
    // Sharper (or cheaper) texture filtering applies to tiles already loaded too.
    const a = this.anisotropy;
    for (const e of this.entries.values()) {
      const map = (e.mesh.material as THREE.MeshStandardMaterial).map;
      if (map && map.anisotropy !== a) { map.anisotropy = a; map.needsUpdate = true; }
    }
  }
  private get anisotropy() {
    return Math.min(this.maxAnisotropy, terrainProfile(this.quality).anisotropy);
  }
  /** Switch ground style (satellite, satellite + detail, painted textures, solid colours). */
  setGround(style: GroundStyle) {
    if (style === this.ground) return;
    this.ground = style;
    this.reset(this.region);
  }
  configure(full: boolean, flat: boolean) {
    if (this.full === full && this.flat === flat) return;
    this.full = full;
    this.flat = flat;
    this.reset(this.region);
  }
  reset(region: Region, style: MapStyle = this.style) {
    this.style = style;
    this.generation++;
    for (const p of this.pending.values()) p.abort();
    this.pending.clear();
    for (const e of this.entries.values()) this.dispose(e);
    this.entries.clear();
    this.failed.clear();
    this.elevation.clear();
    this.bounds.clear();
    this.split.clear();
    this.desired.clear();
    this.drawn = [];
    this.queue = [];
    this.region = { ...region };
    this.roots = regionRoots(this.region);
    this.last = -Infinity;
  }
  private dispose(e: Entry) {
    this.group.remove(e.mesh);
    e.mesh.geometry.dispose();
    const mat = e.mesh.material as THREE.MeshStandardMaterial;
    mat.map?.dispose();
    e.fade.heightMap.value?.dispose();
    mat.dispose();
  }
  private boundsOf(t: TileId) {
    const k = tileKey(t);
    let b = this.bounds.get(k);
    if (!b) {
      b = tileBounds(this.region, t);
      if (this.bounds.size > 6000) this.bounds.clear();
      this.bounds.set(k, b);
    }
    return b;
  }

  /** "Loaded X/Y": Y is the tile count this view needs, X counts up to it. */
  get status() {
    let loaded = 0;
    for (const k of this.desired) if (this.entries.has(k)) loaded++;
    return 'Loaded ' + loaded + '/' + this.desired.size + ' tiles' +
      (this.loading ? ' • ' + (this.pending.size + this.queue.length) + ' loading' : '') +
      (this.failed.size ? ' • ' + this.failed.size + ' unavailable' : '');
  }
  /** Optional diagnostics: what is actually resident and drawn. */
  get stats() {
    let textured = 0, maxZoom = 0, triangles = 0;
    for (const e of this.entries.values()) if ((e.mesh.material as THREE.MeshStandardMaterial).map) textured++;
    for (const k of this.drawn) {
      const e = this.entries.get(k);
      if (!e) continue;
      maxZoom = Math.max(maxZoom, e.tile.z);
      triangles += (e.mesh.geometry.index?.count ?? 0) / 3;
    }
    return {
      drawn: this.drawn.length, resident: this.entries.size, maxZoom, triangles,
      textureMB: (textured * 256 * 256 * 4 * 1.33) / 1048576,
      metresPerPixel: maxZoom ? (40075016.686 * Math.cos((this.region.lat * Math.PI) / 180)) / (256 * 2 ** maxZoom) : 0,
    };
  }

  /**
   * Called every frame. Tile selection runs ~3×/s; fades and the drawn set
   * update every frame. viewHeight is the canvas height in device pixels.
   */
  update(camera: THREE.PerspectiveCamera, viewHeight: number, now: number, aheadX: number, aheadZ: number) {
    this.updateFades(now);
    if (now - this.last >= 350) {
      this.last = now;
      this.select(camera, viewHeight, aheadX, aheadZ);
      this.drawDirty = true;
    }
    if (this.drawDirty) this.refreshDrawn(now);
  }

  private select(camera: THREE.PerspectiveCamera, viewHeight: number, aheadX: number, aheadZ: number) {
    const profile = terrainProfile(this.quality);
    if (this.full) {
      this.split = uniformSplits(this.region, this.roots, fullZoom(this.region, profile.fullBudget));
    } else {
      this.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      this.frustum.setFromProjectionMatrix(this.matrix);
      // Pixels covered by one world unit at distance 1.
      const k = viewHeight / (2 * Math.tan((camera.fov * Math.PI) / 360));
      const cam = camera.position, ahead = new THREE.Vector3(aheadX, cam.y, aheadZ);
      const pixelsPerTile = 256 * profile.texelRatio;
      this.split = selectSplits(this.roots, (t) => {
        const b = this.boundsOf(t), top = this.maxHeightOf(t) / 10 + 5;
        this.box.min.set(b.minX, 0, b.minY);
        this.box.max.set(b.maxX, top, b.maxY);
        const d = Math.max(1, this.box.distanceToPoint(cam));
        let e = (b.size * k) / d / pixelsPerTile;
        if (!this.frustum.intersectsBox(this.box)) e *= 0.3; // keep some detail for orbiting
        const da = Math.max(1, this.box.distanceToPoint(ahead));
        return Math.max(e, ((b.size * k) / da / pixelsPerTile) * 0.5); // preload ahead of the aircraft
      }, this.roots.length + profile.lodBudget, MAX_ZOOM);
    }
    const wanted = desiredTiles(this.roots, this.split);
    this.desired = new Set(wanted.map(tileKey));
    const now = performance.now();
    for (const [k, p] of this.pending) if (!this.desired.has(k)) { p.abort(); this.pending.delete(k); }
    // Coarse tiles first so the view fills quickly, then refine.
    this.queue = wanted
      .filter((t) => { const k = tileKey(t); return !this.entries.has(k) && !this.pending.has(k) && (this.failed.get(k) ?? 0) < now; })
      .sort((a, b) => a.z - b.z);
    this.evict(profile);
    this.pump();
  }

  private maxHeightOf(t: TileId) {
    for (let p = t; p.z >= 0; p = parentOf(p)) {
      const e = this.entries.get(tileKey(p));
      if (e) return e.maxHeight;
      if (p.z === 0) break;
    }
    return 300;
  }

  private evict(profile: { lodBudget: number; fullBudget: number }) {
    const keep = Math.round((this.full ? profile.fullBudget : profile.lodBudget) * 1.2) + this.roots.length * 2 + 20;
    if (this.entries.size <= keep) return;
    const drawn = new Set(this.drawn);
    const spare = [...this.entries.values()]
      .filter((e) => { const k = tileKey(e.tile); return !this.desired.has(k) && !drawn.has(k); })
      .sort((a, b) => a.usedAt - b.usedAt);
    for (const e of spare.slice(0, this.entries.size - keep)) {
      this.entries.delete(tileKey(e.tile));
      this.dispose(e);
    }
  }

  private refreshDrawn(now: number) {
    this.drawDirty = false;
    const next = drawnTiles(this.roots, this.split, (k) => this.entries.has(k));
    const set = new Set(next);
    for (const e of this.entries.values()) {
      const k = tileKey(e.tile), on = set.has(k);
      e.mesh.visible = on;
      if (!on) continue;
      e.usedAt = now;
      if (e.shownAt < 0) this.beginFade(e, now);
    }
    for (const k of this.desired) { const e = this.entries.get(k); if (e) e.usedAt = now; }
    this.drawn = next;
  }

  /** Start morphing a newly drawn tile from the nearest loaded ancestor. */
  private beginFade(e: Entry, now: number) {
    e.shownAt = now;
    const mat = e.mesh.material as THREE.MeshStandardMaterial;
    let a: Entry | undefined;
    for (let p = e.tile; p.z > 0 && !a; ) { p = parentOf(p); a = this.entries.get(tileKey(p)); }
    const parentY = e.mesh.geometry.getAttribute('parentY') as THREE.BufferAttribute;
    const parentMap = (a?.mesh.material as THREE.MeshStandardMaterial | undefined)?.map;
    if (!a) {
      e.fade.mix.value = 1;
      return;
    }
    // Sample the ancestor's height grid at each of this tile's vertices.
    const f = 2 ** (e.tile.z - a.tile.z), ox = (e.tile.x % f) / f, oy = (e.tile.y % f) / f;
    const uv = e.mesh.geometry.getAttribute('uv') as THREE.BufferAttribute;
    const skirt = e.mesh.userData.skirt as number;
    for (let i = 0; i < parentY.count; i++) {
      const h = sampleGrid(a.heights, a.n, ox + uv.getX(i) / f, oy + (1 - uv.getY(i)) / f) / 10;
      parentY.setX(i, i >= (e.n + 1) ** 2 ? h - skirt : h);
    }
    parentY.needsUpdate = true;
    if (parentMap && mat.map) {
      e.fade.parentMap.value = parentMap;
      e.fade.parentScale.value = 1 / f;
      e.fade.parentOffset.value.set(ox, 1 - oy - 1 / f);
    }
    e.fade.mix.value = 0;
  }

  private updateFades(now: number) {
    for (const e of this.entries.values()) {
      if (e.shownAt < 0 || e.fade.mix.value >= 1) continue;
      e.fade.mix.value = Math.min(1, (now - e.shownAt) / FADE_MS);
      if (e.fade.mix.value >= 1) {
        // Done: stop depending on the ancestor's texture.
        e.fade.parentMap.value = (e.mesh.material as THREE.MeshStandardMaterial).map;
        e.fade.parentScale.value = 1;
        e.fade.parentOffset.value.set(0, 0);
      }
    }
  }

  private pump() {
    while (this.pending.size < MAX_REQUESTS && this.queue.length) {
      const t = this.queue.shift()!, k = tileKey(t);
      if (!this.desired.has(k) || this.pending.has(k) || this.entries.has(k)) continue;
      const controller = new AbortController(), gen = this.generation;
      this.pending.set(k, controller);
      void this.load(t, controller.signal)
        .then((e) => {
          if (gen !== this.generation || controller.signal.aborted || this.entries.has(k)) { this.dispose(e); return; }
          e.usedAt = performance.now();
          this.entries.set(k, e);
          this.failed.delete(k);
          this.group.add(e.mesh);
          this.drawDirty = true;
        })
        .catch(() => {
          if (gen === this.generation && !controller.signal.aborted) this.failed.set(k, performance.now() + 30000);
        })
        .finally(() => {
          if (this.pending.get(k) === controller) this.pending.delete(k);
          if (gen === this.generation) this.pump();
        });
    }
  }

  /** Decoded 256×256 Terrarium heights (metres) for an elevation tile, cached. */
  private elevationTile(t: TileId, signal: AbortSignal) {
    const k = tileKey(t);
    let p = this.elevation.get(k);
    if (!p) {
      p = (async () => {
        const response = await fetch('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/' + k + '.png');
        if (!response.ok) throw Error('Terrain unavailable');
        const bitmap = await createImageBitmap(await response.blob());
        const c = document.createElement('canvas');
        c.width = c.height = 256;
        const ctx = c.getContext('2d', { willReadFrequently: true })!;
        ctx.drawImage(bitmap, 0, 0, 256, 256);
        bitmap.close();
        const px = ctx.getImageData(0, 0, 256, 256).data, out = new Float32Array(256 * 256);
        for (let i = 0; i < out.length; i++) {
          const h = decodeHeight(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
          out[i] = h <= -32767 ? 0 : Math.max(0, h); // sea level is the floor
        }
        return out;
      })();
      p.catch(() => this.elevation.delete(k));
      this.elevation.set(k, p);
      if (this.elevation.size > 96) this.elevation.delete(this.elevation.keys().next().value!);
    }
    return signal.aborted ? Promise.reject(Error('aborted')) : p;
  }

  private async load(t: TileId, signal: AbortSignal): Promise<Entry> {
    // Deep tiles (beyond z15) reuse a cropped part of their z15 ancestor's elevation.
    const n = t.z <= 9 ? 32 : t.z <= 11 ? 24 : 16; // vertex spacing stays ≤ ~2 km
    const ez = Math.min(t.z, ELEVATION_MAX_ZOOM), ef = 2 ** (t.z - ez);
    const eTile = { x: Math.floor(t.x / ef), y: Math.floor(t.y / ef), z: ez };
    // Painted styles need real heights for their colours even when the ground is drawn flat.
    const painted = this.ground !== 'satellite';
    const grid = !this.flat || painted ? await this.elevationTile(eTile, signal) : null;
    const heights = new Float32Array((n + 1) ** 2);
    const verts = (n + 1) ** 2, edge = 4 * n; // grid vertices + one skirt vertex per border vertex
    const pos = new Float32Array((verts + edge) * 3), uv = new Float32Array((verts + edge) * 2);
    const colors = new Float32Array((verts + edge) * 3), parentY = new Float32Array(verts + edge);
    const color = new THREE.Color();
    let maxHeight = 0;
    for (let j = 0; j <= n; j++)
      for (let i = 0; i <= n; i++) {
        const u = i / n, v = j / n, idx = j * (n + 1) + i;
        let h = 0;
        if (grid && !this.flat) {
          // Bilinear sample at the matching spot inside the elevation tile.
          const eu = ((t.x % ef) + u) / ef, ev = ((t.y % ef) + v) / ef;
          h = bilinear(grid, eu * 255, ev * 255);
        }
        heights[idx] = h;
        maxHeight = Math.max(maxHeight, h);
        const geo = tileGeo(t.x + u, t.y + v, t.z), p = fromGeo(this.region, geo.lat, geo.lon);
        pos.set([p.x, h / 10, p.y], idx * 3);
        uv.set([u, 1 - v], idx * 2);
        parentY[idx] = h / 10;
        color.setHex(h < 1 ? 0x254b65 : h < 150 ? 0x52754b : h < 700 ? 0x76845a : h < 2000 ? 0x9b896b : 0xb9b6ac);
        colors.set([color.r, color.g, color.b], idx * 3);
      }
    // Skirts: short walls hanging under each edge hide hairline cracks where
    // neighbouring tiles of different detail meet.
    const b = tileBounds(this.region, t);
    const skirt = Math.min(150, b.size * 0.015) + 3;
    const border: number[] = [];
    for (let i = 0; i < n; i++) border.push(i); // top, left→right
    for (let j = 0; j < n; j++) border.push(j * (n + 1) + n); // right, top→bottom
    for (let i = n; i > 0; i--) border.push(n * (n + 1) + i); // bottom, right→left
    for (let j = n; j > 0; j--) border.push(j * (n + 1)); // left, bottom→top
    // Flare each skirt slightly outward (under the neighbouring tile) so it also
    // covers the hairline slivers where a curved tile edge meets a coarser,
    // straighter neighbour — vertical skirts are invisible from straight above.
    const cx = (b.minX + b.maxX) / 2, cz = (b.minY + b.maxY) / 2, flare = b.size * 0.004 + 0.5;
    border.forEach((src, s) => {
      const dst = verts + s, ex = pos[src * 3], ez = pos[src * 3 + 2];
      const d = Math.hypot(ex - cx, ez - cz) || 1;
      pos.set([ex + ((ex - cx) / d) * flare, pos[src * 3 + 1] - skirt, ez + ((ez - cz) / d) * flare], dst * 3);
      uv.set([uv[src * 2], uv[src * 2 + 1]], dst * 2);
      colors.set([colors[src * 3], colors[src * 3 + 1], colors[src * 3 + 2]], dst * 3);
      parentY[dst] = parentY[src] - skirt;
    });
    const indices: number[] = [];
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const a = j * (n + 1) + i, b2 = a + 1, c = a + n + 1, d = c + 1;
        indices.push(a, c, b2, b2, c, d);
      }
    const surface = indices.length;
    for (let s = 0; s < edge; s++) {
      const a = border[s], b2 = border[(s + 1) % edge], sa = verts + s, sb = verts + ((s + 1) % edge);
      indices.push(a, b2, sa, b2, sb, sa); // front face outward, so a glimpse of skirt is lit like the ground
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geom.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geom.setAttribute('parentY', new THREE.BufferAttribute(parentY, 1));
    // Normals from the visible surface only (skirt walls would tilt the edge
    // normals, darkening tile borders and reading as steep slopes), then the
    // skirt vertices borrow their edge vertex's normal.
    geom.setIndex(indices.slice(0, surface));
    geom.computeVertexNormals();
    const normals = geom.getAttribute('normal') as THREE.BufferAttribute;
    border.forEach((src, s) => normals.setXYZ(verts + s, normals.getX(src), normals.getY(src), normals.getZ(src)));
    geom.setIndex(indices);
    geom.computeBoundingSphere();
    const fade: Fade = {
      mix: { value: 1 }, parentMap: { value: null }, parentOffset: { value: new THREE.Vector2() }, parentScale: { value: 1 },
      heightMap: { value: null },
    };
    if (painted && grid) {
      // Smooth height map (half floats, GPU-filtered) so coastlines and sand
      // bands are traced per pixel instead of along triangle edges. Samples sit
      // exactly on the tile edges so neighbouring tiles agree at the seam.
      const r = HEIGHT_RES + 1, data = new Uint16Array(r * r);
      for (let j = 0; j < r; j++)
        for (let i = 0; i < r; i++) {
          const eu = ((t.x % ef) + i / HEIGHT_RES) / ef, ev = ((t.y % ef) + j / HEIGHT_RES) / ef;
          data[j * r + i] = THREE.DataUtils.toHalfFloat(bilinear(grid, eu * 255, ev * 255));
        }
      const map = new THREE.DataTexture(data, r, r, THREE.RedFormat, THREE.HalfFloatType);
      map.minFilter = map.magFilter = THREE.LinearFilter;
      map.needsUpdate = true;
      fade.heightMap.value = map;
    }
    const style = this.ground, photo = usesImagery(style);
    // Painted styles colour the ground in the shader, so no vertex colours.
    const mat = new THREE.MeshStandardMaterial({ vertexColors: photo, side: THREE.DoubleSide, roughness: 1 });
    morphShader(mat, fade, style, this.anisotropy);
    const mesh = new THREE.Mesh(geom, mat);
    mesh.visible = false;
    mesh.userData.skirt = skirt;
    if (photo) try {
      const image = await loadMapImage(t.z, t.x, t.y, this.style, true);
      if (!signal.aborted) {
        const texture = new THREE.Texture(image);
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.anisotropy = this.anisotropy; // keeps ground sharp at low viewing angles
        texture.needsUpdate = true;
        mat.map = texture;
        mat.vertexColors = false;
        fade.parentMap.value = texture;
      }
    } catch {
      /* elevation colours remain available */
    }
    if (signal.aborted) throw Error('aborted');
    return { tile: t, mesh, n, heights, maxHeight, fade, shownAt: -1, usedAt: 0 };
  }
}

function bilinear(grid: Float32Array, x: number, y: number) {
  const x0 = Math.max(0, Math.min(255, Math.floor(x))), y0 = Math.max(0, Math.min(255, Math.floor(y)));
  const x1 = Math.min(255, x0 + 1), y1 = Math.min(255, y0 + 1), fx = x - x0, fy = y - y0;
  const a = grid[y0 * 256 + x0], b = grid[y0 * 256 + x1], c = grid[y1 * 256 + x0], d = grid[y1 * 256 + x1];
  return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
}
/** Bilinear sample of an (n+1)² height grid at u,v ∈ [0,1]. */
function sampleGrid(h: Float32Array, n: number, u: number, v: number) {
  const x = Math.max(0, Math.min(n, u * n)), y = Math.max(0, Math.min(n, v * n));
  const x0 = Math.min(n - 1, Math.floor(x)), y0 = Math.min(n - 1, Math.floor(y)), fx = x - x0, fy = y - y0;
  const r = n + 1, a = h[y0 * r + x0], b = h[y0 * r + x0 + 1], c = h[(y0 + 1) * r + x0], d = h[(y0 + 1) * r + x0 + 1];
  return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
}
