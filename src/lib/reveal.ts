import type L from "leaflet";
import type { CountryFeature } from "./geo";
import { countryPath, countryRevealAlpha, paintUnlockHoles } from "./fog";

/**
 * The "reveal" map style: the world is a pale road map, but everywhere you've
 * been shows through as satellite imagery. It reuses the fog-of-war unlock
 * geometry — country reveals at low zooms handing over to per-visit circles —
 * as an alpha mask over satellite tiles composited on the overlay canvas, so
 * the reveal radius at every zoom matches the fog game exactly.
 *
 * Tiles are drawn onto the canvas (rather than CSS-masking a Leaflet tile
 * layer) because masking DOM elements with soft-edged shapes needs SVG
 * fragment masks, which iOS Safari doesn't reliably support.
 */

const TILE_SIZE = 256;
/** Esri World Imagery serves up to this zoom. */
const MAX_TILE_ZOOM = 19;
const CACHE_LIMIT = 400;

export const SATELLITE_ATTRIBUTION =
  'Imagery &copy; <a href="https://www.esri.com/">Esri</a>';

function tileUrl(z: number, x: number, y: number): string {
  return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
}

/**
 * Satellite tiles keyed z/x/y. Map insertion order doubles as LRU order for
 * eviction. Failed tiles stay cached (they just never draw) so a bad tile
 * isn't re-requested every frame.
 */
export class TileCache {
  private tiles = new Map<string, HTMLImageElement>();

  /** `onLoad` fires when any tile arrives, so the caller can redraw. */
  constructor(private onLoad: () => void) {}

  get(z: number, x: number, y: number): HTMLImageElement {
    const key = `${z}/${x}/${y}`;
    const cached = this.tiles.get(key);
    if (cached) {
      this.tiles.delete(key);
      this.tiles.set(key, cached); // refresh LRU position
      return cached;
    }

    const img = new Image();
    // Esri serves CORS headers; loading anonymously keeps the canvas
    // untainted (harmless today, but tainting is contagious and forbids any
    // future pixel readback, e.g. a shareable snapshot).
    img.crossOrigin = "anonymous";
    img.src = tileUrl(z, x, y);
    img.onload = () => this.onLoad();
    this.tiles.set(key, img);

    for (const oldKey of this.tiles.keys()) {
      if (this.tiles.size <= CACHE_LIMIT) break;
      this.tiles.delete(oldKey);
    }
    return img;
  }
}

/**
 * Paint the reveal style onto the overlay canvas: satellite tiles across the
 * viewport, clipped to the unlock mask. `maskCanvas` is a caller-owned
 * scratch canvas (never attached to the DOM). Called on every map move/zoom
 * frame, like drawFog.
 */
export function drawReveal(
  map: L.Map,
  canvas: HTMLCanvasElement,
  maskCanvas: HTMLCanvasElement,
  points: [number, number][],
  visitedCountries: CountryFeature[],
  tiles: TileCache
): void {
  const size = map.getSize();
  const dpr = window.devicePixelRatio || 1;
  for (const c of [canvas, maskCanvas]) {
    c.width = Math.round(size.x * dpr);
    c.height = Math.round(size.y * dpr);
  }
  canvas.style.width = `${size.x}px`;
  canvas.style.height = `${size.y}px`;

  const ctx = canvas.getContext("2d");
  const maskCtx = maskCanvas.getContext("2d");
  if (!ctx || !maskCtx) return;

  const zoom = map.getZoom();

  // 1. The unlock mask: the fog's exact geometry, painted white-on-clear.
  maskCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  maskCtx.clearRect(0, 0, size.x, size.y);

  const reveal = countryRevealAlpha(zoom);
  if (reveal > 0) {
    maskCtx.globalAlpha = reveal;
    maskCtx.fillStyle = "#fff";
    for (const lngOffset of [-360, 0, 360]) {
      for (const country of visitedCountries) {
        const path = countryPath(map, size, country, lngOffset);
        if (path) maskCtx.fill(path, "evenodd");
      }
    }
    maskCtx.globalAlpha = 1;
  }
  paintUnlockHoles(maskCtx, map, size, points, "255, 255, 255");

  // 2. Satellite tiles across the viewport. Integer tile zoom, scaled to the
  // current (possibly fractional, mid-pinch) map zoom.
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, size.x, size.y);

  const tz = Math.min(Math.max(Math.round(zoom), 0), MAX_TILE_ZOOM);
  const scale = TILE_SIZE * 2 ** (zoom - tz); // on-screen size of one tile
  const worldTiles = 2 ** tz;

  const nw = map.project(map.containerPointToLatLng([0, 0]), tz);
  const se = map.project(map.containerPointToLatLng([size.x, size.y]), tz);
  const minX = Math.floor(nw.x / TILE_SIZE);
  const maxX = Math.floor(se.x / TILE_SIZE);
  const minY = Math.max(0, Math.floor(nw.y / TILE_SIZE));
  const maxY = Math.min(worldTiles - 1, Math.floor(se.y / TILE_SIZE));

  // One shared corner keeps tiles on an exact grid — per-tile projection
  // could round differently per tile and open hairline seams.
  const corner = map.latLngToContainerPoint(
    map.unproject([minX * TILE_SIZE, minY * TILE_SIZE], tz)
  );
  const originX = Math.round(corner.x);
  const originY = Math.round(corner.y);

  for (let ty = minY; ty <= maxY; ty++) {
    for (let tx = minX; tx <= maxX; tx++) {
      // Unwrapped tx places the tile on the correct world copy
      // (worldCopyJump); the wrapped x is what the server knows about.
      const wrappedX = ((tx % worldTiles) + worldTiles) % worldTiles;
      const img = tiles.get(tz, wrappedX, ty);
      if (!img.complete || !img.naturalWidth) continue;

      ctx.drawImage(
        img,
        originX + (tx - minX) * scale,
        originY + (ty - minY) * scale,
        scale,
        scale
      );
    }
  }

  // 3. Keep satellite only where the mask says "unlocked".
  ctx.globalCompositeOperation = "destination-in";
  ctx.drawImage(maskCanvas, 0, 0, size.x, size.y);
  ctx.globalCompositeOperation = "source-over";
}
