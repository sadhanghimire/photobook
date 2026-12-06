import L from "leaflet";
import type { CountryFeature } from "./geo";

/**
 * Countries you've been to stay at full brightness; everywhere else sits
 * under a light dim so your countries stand out.
 *
 * The dim is a single Leaflet polygon: a rectangle over the whole world with
 * every visited country cut out as a hole. Being a normal Leaflet vector
 * layer, it moves in lockstep with the tiles during pan and zoom animations.
 */
const DIM_STYLE: L.PathOptions = {
  stroke: false,
  fillColor: "#0f172a",
  fillOpacity: 0.45,
  fillRule: "evenodd",
  interactive: false,
};

/** worldCopyJump shows the world side by side; cover a copy either side. */
const WORLD_COPIES = [-360, 0, 360];

function dimRings(visitedCountries: CountryFeature[]): L.LatLngExpression[][] {
  const rings: L.LatLngExpression[][] = [
    // Outer rectangle spanning all three world copies. Leaflet clamps the
    // latitude to Web Mercator's limit, so ±90 just means "top and bottom".
    [
      [90, -540],
      [90, 540],
      [-90, 540],
      [-90, -540],
    ],
  ];

  for (const lngOffset of WORLD_COPIES) {
    for (const country of visitedCountries) {
      for (const polygon of country.polygons) {
        // All rings, so even-odd fill also re-dims enclaves inside a
        // visited country (e.g. Lesotho inside South Africa).
        for (const ring of polygon) {
          rings.push(ring.map(([lng, lat]) => [lat, lng + lngOffset] as L.LatLngTuple));
        }
      }
    }
  }
  return rings;
}

/** Create the dim layer. Call `updateDimLayer` when visited countries change. */
export function createDimLayer(visitedCountries: CountryFeature[]): L.Polygon {
  return L.polygon(dimRings(visitedCountries), DIM_STYLE);
}

export function updateDimLayer(layer: L.Polygon, visitedCountries: CountryFeature[]): void {
  layer.setLatLngs(dimRings(visitedCountries));
}
