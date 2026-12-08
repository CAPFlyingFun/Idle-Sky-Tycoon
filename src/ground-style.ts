// Ground styles for the 3D terrain (Settings → Graphics → Ground style).
//
//  satellite — Esri World Imagery photos (the original look)
//  detail    — satellite colours, with Beyond Extinction's ground pictures laid
//              over them up close so the ground stays crisp when you zoom in
//  textures  — no photos: Beyond Extinction's ground pictures painted by height
//              and slope (sand, grass, forest, soil, rock, snow)
//  colours   — no pictures at all: Galaxy Defenders: Motherlands' approved
//              base + accent palette, patterned with noise
//
// The painting rules are the same for every painted style, so they match:
//   water at sea level, sand from 0–2 m (and on low flat ground up to ~6 m),
//   grass with forest patches, soil on slopes, rock on steep/high ground,
//   snow on the peaks.
import * as THREE from 'three';

export const GROUND_STYLES = ['satellite', 'detail', 'textures', 'colours'] as const;
export type GroundStyle = (typeof GROUND_STYLES)[number];
export const GROUND_LABELS: Record<GroundStyle, string> = {
  satellite: 'Satellite',
  detail: 'Satellite + texture detail',
  textures: 'Painted textures',
  colours: 'Solid colours',
};
export const groundStyle = (v: unknown): GroundStyle =>
  GROUND_STYLES.includes(v as GroundStyle) ? (v as GroundStyle) : 'satellite';
/** Styles that still download satellite photos. */
export const usesImagery = (s: GroundStyle) => s === 'satellite' || s === 'detail';

const KINDS = ['sand', 'grass', 'forest', 'soil', 'rock', 'snow'] as const;

// Galaxy Defenders: Motherlands palette (approved 2026-11-24) + snow and water.
const PALETTE: Record<(typeof KINDS)[number] | 'water', [string, string]> = {
  sand: ['#D7D4C1', '#BDB49A'],
  grass: ['#468D72', '#528C9F'],
  forest: ['#234F43', '#2F6A55'],
  soil: ['#8B6652', '#6E4F40'],
  rock: ['#6B6661', '#8B6652'],
  snow: ['#E8EDF0', '#C9D3DA'],
  water: ['#1D4E6B', '#2A6A86'],
};

// One shared set of uniforms: pictures download once, only when a style needs them.
let pictures: Record<string, { value: THREE.Texture | null }> | null = null;
const colours: Record<string, { value: THREE.Color }> = {};
for (const [k, [a, b]] of Object.entries(PALETTE)) {
  colours['c_' + k + '0'] = { value: new THREE.Color(a) };
  colours['c_' + k + '1'] = { value: new THREE.Color(b) };
}
export function groundUniforms(style: GroundStyle, anisotropy: number) {
  const out: Record<string, { value: unknown }> = { ...colours };
  if (style === 'detail' || style === 'textures') {
    if (!pictures) {
      pictures = {};
      const loader = new THREE.TextureLoader();
      for (const k of KINDS) {
        const t = loader.load(import.meta.env.BASE_URL + 'ground/' + k + '.jpg');
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = anisotropy;
        pictures['t_' + k] = { value: t };
      }
    }
    Object.assign(out, pictures);
  }
  return out;
}

export const GROUND_VERTEX = `
varying vec3 vGroundW;
varying vec3 vGroundN;
varying vec2 vGroundUv;`;
export const GROUND_VERTEX_MAIN = `
vGroundW = (modelMatrix * vec4(transformed, 1.0)).xyz;
vGroundN = normalize(mat3(modelMatrix) * objectNormal);
vGroundUv = uv;`;

// Fragment helpers. World units are 10 m; vGroundW.y * 10.0 is metres above sea level.
export const GROUND_FRAGMENT = `
varying vec3 vGroundW;
varying vec3 vGroundN;
varying vec2 vGroundUv;
#ifdef GROUND_HEIGHTMAP
uniform sampler2D uHeightMap;
// Metres above sea level from the tile's smooth height map (129 samples, edge-aligned).
float groundHeight() { return texture2D(uHeightMap, (vec2(vGroundUv.x, 1.0 - vGroundUv.y) * 128.0 + 0.5) / 129.0).r; }
#else
float groundHeight() { return vGroundW.y * 10.0; }
#endif
uniform vec3 c_sand0, c_sand1, c_grass0, c_grass1, c_forest0, c_forest1, c_soil0, c_soil1,
  c_rock0, c_rock1, c_snow0, c_snow1, c_water0, c_water1;
#if defined(GROUND_TEXTURES) || defined(GROUND_DETAIL)
uniform sampler2D t_sand, t_grass, t_forest, t_soil, t_rock, t_snow;
#endif
// Sinless hash (stays clean at large world coordinates on mobile GPUs).
float gHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float gNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(gHash(i), gHash(i + vec2(1.0, 0.0)), f.x), mix(gHash(i + vec2(0.0, 1.0)), gHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float gFbm(vec2 p) { return gNoise(p) * 0.5 + gNoise(p * 2.03 + 11.7) * 0.3 + gNoise(p * 4.11 + 3.1) * 0.2; }

// How much of each kind of ground is here (applied in order, later wins).
struct GroundMix { float forest; float soil; float rock; float snow; float sand; float water; };
GroundMix groundMix(vec3 w, vec3 n, float h) {
  float ny = clamp(n.y, 0.0, 1.0);
  float macro = gFbm(w.xz / 900.0), local = gFbm(w.xz / 40.0 + 7.0), fine = gFbm(w.xz / 3.0 + 19.0);
  GroundMix m;
  m.forest = smoothstep(0.47, 0.6, macro) * (1.0 - smoothstep(1600.0, 2200.0, h));
  m.soil = smoothstep(0.97, 0.9, ny) * 0.8;
  m.rock = max(smoothstep(0.85, 0.72, ny), smoothstep(2300.0, 2900.0, h + (local - 0.5) * 500.0));
  m.snow = smoothstep(3000.0, 3400.0, h + (local - 0.5) * 600.0) * smoothstep(0.6, 0.8, ny);
  // Sand: 0–2 m everywhere, plus low flat ground near the water.
  float beach = 1.0 - smoothstep(1.5, 3.0, h + (local - 0.5) * 2.0);
  float lowFlat = (1.0 - smoothstep(3.0, 6.0, h + (local - 0.5) * 2.0)) * smoothstep(0.996, 0.9995, ny) * 0.7;
  m.sand = max(beach, lowFlat);
  // A little fine noise keeps the waterline natural instead of traced.
  // (Only at the shore: open sea is exactly 0 m and must stay water.)
  m.water = 1.0 - smoothstep(0.05, 0.35, h + (fine - 0.5) * 0.4 * smoothstep(0.0, 0.5, h));
  return m;
}
vec3 layer(vec3 grass, vec3 forest, vec3 soil, vec3 rock, vec3 snow, vec3 sand, vec3 water, GroundMix m) {
  vec3 c = mix(grass, forest, m.forest);
  c = mix(c, soil, m.soil);
  c = mix(c, rock, m.rock);
  c = mix(c, snow, m.snow);
  c = mix(c, sand, m.sand);
  return mix(c, water, m.water);
}
// Picture repeat size grows with distance so tiling never shows from altitude:
// ~40 m repeats close up, kilometres when seen from far away.
float groundLevel() { return max(0.0, log2(distance(cameraPosition, vGroundW) / 60.0)); }
#if defined(GROUND_TEXTURES) || defined(GROUND_DETAIL)
vec3 pic(sampler2D t, vec2 uv, float lvl) {
  float l0 = floor(lvl), s = exp2(l0);
  vec3 a = texture2D(t, uv / s).rgb, b = texture2D(t, uv / (s * 2.0) + vec2(0.37, 0.71)).rgb;
  return mix(a, b, lvl - l0);
}
vec3 paintedGround(vec3 w, GroundMix m, float lvl) {
  vec2 uv = w.xz / 4.0;
  vec3 water = mix(c_water0, c_water1, gFbm(w.xz / 300.0));
  return layer(pic(t_grass, uv, lvl), m.forest > 0.01 ? pic(t_forest, uv, lvl) : vec3(0.0),
    m.soil > 0.01 ? pic(t_soil, uv, lvl) : vec3(0.0), m.rock > 0.01 ? pic(t_rock, uv, lvl) : vec3(0.0),
    m.snow > 0.01 ? pic(t_snow, uv, lvl) : vec3(0.0), m.sand > 0.01 ? pic(t_sand, uv, lvl) : vec3(0.0), water, m);
}
#endif
vec3 colouredGround(vec3 w, GroundMix m, float lvl) {
  // Accent pattern at a distance-matched size, fading to the plain mix far away.
  float s = 8.0 * exp2(floor(lvl));
  float a = mix(gFbm(w.xz / s), gFbm(w.xz / (s * 2.0) + 5.0), fract(lvl));
  a = mix(smoothstep(0.35, 0.75, a), 0.5, smoothstep(6.0, 9.0, lvl));
  return layer(mix(c_grass0, c_grass1, a), mix(c_forest0, c_forest1, a), mix(c_soil0, c_soil1, a),
    mix(c_rock0, c_rock1, a), mix(c_snow0, c_snow1, a), mix(c_sand0, c_sand1, a), mix(c_water0, c_water1, a), m);
}`;

// Replaces the colour step after the satellite map has been applied.
export const GROUND_FRAGMENT_MAIN = `
#if defined(GROUND_TEXTURES) || defined(GROUND_COLOURS) || defined(GROUND_DETAIL)
{
  GroundMix gm = groundMix(vGroundW, normalize(vGroundN), groundHeight());
  float lvl = groundLevel();
#if defined(GROUND_TEXTURES)
  diffuseColor.rgb = paintedGround(vGroundW, gm, lvl);
#elif defined(GROUND_COLOURS)
  diffuseColor.rgb = colouredGround(vGroundW, gm, lvl);
#else
  // Detail: keep the photo's colour, borrow the pictures' light/dark grain up close.
  float strength = (1.0 - smoothstep(4.0, 8.5, lvl)) * (1.0 - gm.water) * 0.85;
  if (strength > 0.01) {
    vec3 grain = paintedGround(vGroundW, gm, lvl);
    // Each picture's own average colour (its smallest mip level).
    vec3 avg = layer(textureLod(t_grass, vec2(0.5), 20.0).rgb, textureLod(t_forest, vec2(0.5), 20.0).rgb,
      textureLod(t_soil, vec2(0.5), 20.0).rgb, textureLod(t_rock, vec2(0.5), 20.0).rgb,
      textureLod(t_snow, vec2(0.5), 20.0).rgb, textureLod(t_sand, vec2(0.5), 20.0).rgb, grain, gm);
    float f = clamp(dot(grain, vec3(0.333)) / max(0.04, dot(avg, vec3(0.333))), 0.55, 1.5);
    diffuseColor.rgb *= mix(1.0, f, strength);
  }
#endif
}
#endif`;
