import type L from "leaflet";
import type { CountryFeature } from "./geo";

const FOG_COLOR = "rgba(2, 6, 23, 0.85)";
/** Holes never shrink below this, so unlocks stay visible at world zoom. */
const MIN_HOLE_PX = 26;
/** Cap keeps radial gradients sane when fully zoomed into an unlocked area. */
const MAX_HOLE_PX = 6000;
const EARTH_CIRCUMFERENCE_M = 40_075_016.686;

/**
 * The reveal radius around a visited point shrinks as you zoom in, so the
 * game gets harder at every scale: a city visit looks conquered from afar,
 * but up close only the streets you actually walked are clear.
 * Anchors are (zoom, meters); between them the radius interpolates
 * log-linearly so the transition feels smooth while zooming.
 */
const RADIUS_ANCHORS: [number, number][] = [
  [6, 30_000], // region scale
  [8, 15_000],
  [10, 5_000], // city scale
  [12, 1_500], // neighborhood scale
  [14, 500],
  [16, 250], // street scale
];

export function unlockRadiusM(zoom: number): number {
  const [firstZoom, firstRadius] = RADIUS_ANCHORS[0];
  const [lastZoom, lastRadius] = RADIUS_ANCHORS[RADIUS_ANCHORS.length - 1];
  if (zoom <= firstZoom) return firstRadius;
  if (zoom >= lastZoom) return lastRadius;

  for (let i = 0; i < RADIUS_ANCHORS.length - 1; i++) {
    const [z1, r1] = RADIUS_ANCHORS[i];
    const [z2, r2] = RADIUS_ANCHORS[i + 1];
    if (zoom >= z1 && zoom <= z2) {
      const t = (zoom - z1) / (z2 - z1);
      return Math.exp(Math.log(r1) + t * (Math.log(r2) - Math.log(r1)));
    }
  }
  return lastRadius;
}

/**
 * How strongly visited countries shine through the fog: full at continent
 * zooms, fading to nothing by regional zooms — where the game hands over to
 * the per-visit holes.
 */
const COUNTRY_REVEAL_MAX = 0.7;
const COUNTRY_FULL_UNTIL_ZOOM = 4.5;
const COUNTRY_GONE_AT_ZOOM = 7.5;

export function countryRevealAlpha(zoom: number): number {
  if (zoom <= COUNTRY_FULL_UNTIL_ZOOM) return COUNTRY_REVEAL_MAX;
  if (zoom >= COUNTRY_GONE_AT_ZOOM) return 0;
  const t =
    (zoom - COUNTRY_FULL_UNTIL_ZOOM) /
    (COUNTRY_GONE_AT_ZOOM - COUNTRY_FULL_UNTIL_ZOOM);
  return COUNTRY_REVEAL_MAX * (1 - t);
}

/** Subtle tint over visited countries so they read as "yours", not just dimmer fog. */
const COUNTRY_TINT = "rgba(125, 211, 252, 0.12)";

/**
 * Build a country's outline as a screen-space path, or null if it's outside
 * the viewport. `lngOffset` (±360) draws the copies that worldCopyJump shows.
 */
export function countryPath(
  map: L.Map,
  size: L.Point,
  country: CountryFeature,
  lngOffset: number
): Path2D | null {
  const [minLng, minLat, maxLng, maxLat] = country.bbox;
  const sw = map.latLngToContainerPoint([minLat, minLng + lngOffset]);
  const ne = map.latLngToContainerPoint([maxLat, maxLng + lngOffset]);
  if (ne.x < 0 || sw.x > size.x || sw.y < 0 || ne.y > size.y) return null;

  const path = new Path2D();
  for (const polygon of country.polygons) {
    for (const ring of polygon) {
      for (let i = 0; i < ring.length; i++) {
        const p = map.latLngToContainerPoint([ring[i][1], ring[i][0] + lngOffset]);
        if (i === 0) path.moveTo(p.x, p.y);
        else path.lineTo(p.x, p.y);
      }
      path.closePath();
    }
  }
  return path;
}

/**
 * Paint the fog-of-war onto a canvas that sits over the map: a dark veil over
 * the whole viewport, visited countries shining through at low zooms, and a
 * soft-edged hole punched out around each unlocked point. Called on every map
 * move/zoom frame, so everything off-screen is culled.
 */
export function drawFog(
  map: L.Map,
  canvas: HTMLCanvasElement,
  points: [number, number][],
  visitedCountries: CountryFeature[]
): void {
  const size = map.getSize();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(size.x * dpr);
  canvas.height = Math.round(size.y * dpr);
  canvas.style.width = `${size.x}px`;
  canvas.style.height = `${size.y}px`;

  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, size.x, size.y);
  ctx.fillStyle = FOG_COLOR;
  ctx.fillRect(0, 0, size.x, size.y);

  const zoom = map.getZoom();

  // 1. Country-level reveal (zoomed out only).
  const reveal = countryRevealAlpha(zoom);
  if (reveal > 0) {
    for (const lngOffset of [-360, 0, 360]) {
      for (const country of visitedCountries) {
        const path = countryPath(map, size, country, lngOffset);
        if (!path) continue;

        ctx.globalCompositeOperation = "destination-out";
        ctx.globalAlpha = reveal;
        ctx.fillStyle = "#000";
        ctx.fill(path, "evenodd");

        ctx.globalCompositeOperation = "source-over";
        ctx.fillStyle = COUNTRY_TINT;
        ctx.fill(path, "evenodd");
        ctx.globalAlpha = 1;
      }
    }
  }

  // 2. Per-visit holes, radius shrinking with zoom.
  ctx.globalCompositeOperation = "destination-out";
  paintUnlockHoles(ctx, map, size, points, "0, 0, 0");
  ctx.globalCompositeOperation = "source-over";
}

/**
 * Paint the soft-edged per-visit unlock circles. The same drawing serves two
 * masters: the fog punches them out of its veil (destination-out, any rgb),
 * and the satellite reveal paints them white into its alpha mask
 * (source-over, "255, 255, 255"). The caller sets the composite mode; `rgb`
 * is the gradient's base color as an "r, g, b" string.
 */
export function paintUnlockHoles(
  ctx: CanvasRenderingContext2D,
  map: L.Map,
  size: L.Point,
  points: [number, number][],
  rgb: string
): void {
  const zoom = map.getZoom();
  const radiusM = unlockRadiusM(zoom);

  for (const [lat, lng] of points) {
    const metersPerPixel =
      (EARTH_CIRCUMFERENCE_M * Math.cos((lat * Math.PI) / 180)) / (256 * 2 ** zoom);
    const radius = Math.min(
      Math.max(radiusM / metersPerPixel, MIN_HOLE_PX),
      MAX_HOLE_PX
    );

    // With worldCopyJump the same point can appear on adjacent world copies.
    for (const copyLng of [lng - 360, lng, lng + 360]) {
      const p = map.latLngToContainerPoint([lat, copyLng]);
      if (
        p.x + radius < 0 ||
        p.x - radius > size.x ||
        p.y + radius < 0 ||
        p.y - radius > size.y
      ) {
        continue;
      }

      const hole = ctx.createRadialGradient(p.x, p.y, radius * 0.55, p.x, p.y, radius);
      hole.addColorStop(0, `rgba(${rgb}, 1)`);
      hole.addColorStop(1, `rgba(${rgb}, 0)`);
      ctx.fillStyle = hole;
      ctx.beginPath();
      ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
