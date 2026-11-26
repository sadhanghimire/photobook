/**
 * Country boundaries for the fog-of-war: visiting any point inside a country
 * unlocks the whole country at low zooms. Boundaries come from a bundled
 * Natural Earth-derived GeoJSON (public domain, ~250 KB, 1:110m resolution —
 * coarse, but the country reveal fades out before you're close enough to see).
 */

/** A ring is a closed loop of [lng, lat] pairs (GeoJSON order). */
type Ring = [number, number][];

export type CountryFeature = {
  id: string;
  name: string;
  /** Polygons, each a list of rings (outer + holes). */
  polygons: Ring[][];
  /** [minLng, minLat, maxLng, maxLat] for cheap culling and hit tests. */
  bbox: [number, number, number, number];
};

type GeoJsonFeature = {
  id?: string;
  properties?: { name?: string };
  geometry: {
    type: "Polygon" | "MultiPolygon";
    coordinates: Ring[] | Ring[][];
  };
};

function computeBbox(polygons: Ring[][]): [number, number, number, number] {
  let minLng = Infinity,
    minLat = Infinity,
    maxLng = -Infinity,
    maxLat = -Infinity;
  for (const polygon of polygons) {
    for (const [lng, lat] of polygon[0]) {
      // outer ring bounds the holes too
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
  }
  return [minLng, minLat, maxLng, maxLat];
}

/** Fetch and normalize the bundled countries file. */
export async function loadCountries(): Promise<CountryFeature[]> {
  const res = await fetch("/data/countries.geo.json");
  if (!res.ok) throw new Error(`countries.geo.json: HTTP ${res.status}`);
  const geojson = (await res.json()) as { features: GeoJsonFeature[] };

  return geojson.features.map((feature) => {
    const polygons =
      feature.geometry.type === "Polygon"
        ? [feature.geometry.coordinates as Ring[]]
        : (feature.geometry.coordinates as Ring[][]);

    return {
      id: feature.id ?? feature.properties?.name ?? "unknown",
      name: feature.properties?.name ?? feature.id ?? "Unknown",
      polygons,
      bbox: computeBbox(polygons),
    };
  });
}

/** Even-odd ray cast across all rings, so holes are handled correctly. */
function pointInPolygon(lat: number, lng: number, rings: Ring[]): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (
        yi > lat !== yj > lat &&
        lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi
      ) {
        inside = !inside;
      }
    }
  }
  return inside;
}

/** Which country contains this point? Null for oceans / unmapped spots. */
export function findCountry(
  countries: CountryFeature[],
  [lat, lng]: [number, number]
): CountryFeature | null {
  for (const country of countries) {
    const [minLng, minLat, maxLng, maxLat] = country.bbox;
    if (lat < minLat || lat > maxLat || lng < minLng || lng > maxLng) continue;
    for (const polygon of country.polygons) {
      if (pointInPolygon(lat, lng, polygon)) return country;
    }
  }
  return null;
}
