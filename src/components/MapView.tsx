"use client";

import L from "leaflet";
import { useEffect, useRef } from "react";
import type { Photo } from "@/lib/photos";
import { drawFog } from "@/lib/fog";
import { drawReveal, TileCache, SATELLITE_ATTRIBUTION } from "@/lib/reveal";
import type { CountryFeature } from "@/lib/geo";

/**
 * How the map shows where you've been:
 * - "fog": dark fog of war, holes punched around visited spots.
 * - "reveal": pale road map everywhere, satellite imagery where you've been.
 * - "plain": ordinary map, no overlay.
 */
export type MapStyle = "fog" | "reveal" | "plain";

type MapViewProps = {
  photos: Photo[];
  unlocked: [number, number][];
  /** Countries the user has set foot in — revealed through the fog when zoomed out. */
  visitedCountries: CountryFeature[];
  mapStyle: MapStyle;
  currentLocation: [number, number] | null;
  onCenterChange: (center: [number, number]) => void;
  onOpenGroup: (photos: Photo[]) => void;
};

/**
 * Photos taken at (nearly) the same spot collapse into one stacked marker.
 * ~4 decimal places of lat/lng is roughly a 10 m square, which matches GPS
 * accuracy — anything closer than that is "the same place".
 */
function groupKey(position: [number, number]): string {
  return `${position[0].toFixed(4)},${position[1].toFixed(4)}`;
}

function groupPhotos(photos: Photo[]): Photo[][] {
  const groups = new Map<string, Photo[]>();
  for (const photo of photos) {
    const key = groupKey(photo.position);
    const group = groups.get(key);
    if (group) group.push(photo);
    else groups.set(key, [photo]);
  }
  return [...groups.values()];
}

export default function MapView({
  photos,
  unlocked,
  visitedCountries,
  mapStyle,
  currentLocation,
  onCenterChange,
  onOpenGroup,
}: MapViewProps) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerLayerRef = useRef<L.LayerGroup | null>(null);
  const currentLocationRef = useRef(currentLocation);
  const onCenterChangeRef = useRef(onCenterChange);
  const onOpenGroupRef = useRef(onOpenGroup);
  const unlockedRef = useRef(unlocked);
  const visitedCountriesRef = useRef(visitedCountries);
  const mapStyleRef = useRef(mapStyle);
  const redrawFogRef = useRef<(() => void) | null>(null);
  const applyStyleRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    currentLocationRef.current = currentLocation;
  }, [currentLocation]);

  useEffect(() => {
    onCenterChangeRef.current = onCenterChange;
  }, [onCenterChange]);

  useEffect(() => {
    onOpenGroupRef.current = onOpenGroup;
  }, [onOpenGroup]);

  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) {
      return;
    }

    const initialCenter = currentLocationRef.current ?? photos.at(-1)?.position ?? [20, 0];

    const map = L.map(mapContainerRef.current, {
      center: initialCenter,
      zoom: 2,
      worldCopyJump: true,
      zoomControl: true,
    });

    // Two base looks: the normal road map, and a pale near-white map for the
    // "reveal" style where locked areas should read as unexplored.
    const roadLayer = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    });
    const paleLayer = L.tileLayer("https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png", {
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
    });

    mapRef.current = map;
    markerLayerRef.current = L.layerGroup().addTo(map);

    // Overlay canvas (fog of war, or the satellite reveal) lives in its own
    // pane between the tiles (200) and the markers (600), so photo markers
    // always show above it. The pane pans with the map, so every redraw pins
    // the canvas back to the viewport origin before painting in container
    // coordinates.
    map.createPane("fog");
    const fogPane = map.getPane("fog")!;
    fogPane.style.zIndex = "350";
    fogPane.style.pointerEvents = "none";

    const fogCanvas = document.createElement("canvas");
    fogCanvas.style.position = "absolute";
    fogPane.appendChild(fogCanvas);
    // Scratch canvas for the reveal style's alpha mask; never enters the DOM.
    const maskCanvas = document.createElement("canvas");

    const redrawFog = () => {
      const style = mapStyleRef.current;
      fogCanvas.style.display = style === "plain" ? "none" : "";
      if (style === "plain") return;

      L.DomUtil.setPosition(fogCanvas, map.containerPointToLayerPoint([0, 0]));
      if (style === "fog") {
        drawFog(map, fogCanvas, unlockedRef.current, visitedCountriesRef.current);
      } else {
        drawReveal(
          map,
          fogCanvas,
          maskCanvas,
          unlockedRef.current,
          visitedCountriesRef.current,
          tileCache
        );
      }
    };

    // Satellite tiles arrive asynchronously (often many per pan); coalesce
    // their redraws into one per frame.
    let redrawQueued = 0;
    const tileCache = new TileCache(() => {
      if (redrawQueued) return;
      redrawQueued = requestAnimationFrame(() => {
        redrawQueued = 0;
        redrawFog();
      });
    });

    const applyStyle = () => {
      const wantPale = mapStyleRef.current === "reveal";
      const wanted = wantPale ? paleLayer : roadLayer;
      const unwanted = wantPale ? roadLayer : paleLayer;
      if (map.hasLayer(unwanted)) map.removeLayer(unwanted);
      if (!map.hasLayer(wanted)) wanted.addTo(map);
      // The satellite imagery is canvas-drawn, so its credit doesn't come
      // with a tile layer — toggle it by hand.
      if (wantPale) map.attributionControl.addAttribution(SATELLITE_ATTRIBUTION);
      else map.attributionControl.removeAttribution(SATELLITE_ATTRIBUTION);
    };

    applyStyleRef.current = applyStyle;
    applyStyle();

    redrawFogRef.current = redrawFog;
    redrawFog();
    // "resize" fires from invalidateSize(), which rescues the map when the
    // initial mobile layout reported zero height — the fog must follow suit.
    map.on("move zoom moveend zoomend resize", redrawFog);

    const reportCenter = () => {
      const center = map.getCenter();
      onCenterChangeRef.current([center.lat, center.lng]);
    };

    reportCenter();
    map.on("moveend", reportCenter);

    // Force Leaflet to recalculate sizes on mobile where the initial
    // layout may report zero height due to the browser UI bars.
    setTimeout(() => {
      try {
        map.invalidateSize();
      } catch {
        // ignore
      }
    }, 200);

    const handleResize = () => {
      map.invalidateSize();
      redrawFog();
    };

    window.addEventListener("resize", handleResize);

    return () => {
      if (redrawQueued) cancelAnimationFrame(redrawQueued);
      map.off("moveend", reportCenter);
      map.off("move zoom moveend zoomend resize", redrawFog);
      map.remove();
      fogCanvas.remove();
      redrawFogRef.current = null;
      applyStyleRef.current = null;
      mapRef.current = null;
      markerLayerRef.current = null;
      window.removeEventListener("resize", handleResize);
    };
  }, []);

  useEffect(() => {
    unlockedRef.current = unlocked;
    redrawFogRef.current?.();
  }, [unlocked]);

  useEffect(() => {
    visitedCountriesRef.current = visitedCountries;
    redrawFogRef.current?.();
  }, [visitedCountries]);

  useEffect(() => {
    mapStyleRef.current = mapStyle;
    applyStyleRef.current?.();
    redrawFogRef.current?.();
  }, [mapStyle]);

  useEffect(() => {
    if (!mapRef.current || !currentLocation) {
      return;
    }

    mapRef.current.setView(currentLocation, Math.max(mapRef.current.getZoom(), 14), {
      animate: true,
      duration: 0.5,
    });
  }, [currentLocation]);

  useEffect(() => {
    if (!mapRef.current || !markerLayerRef.current) {
      return;
    }

    markerLayerRef.current.clearLayers();

    for (const group of groupPhotos(photos)) {
      const cover = group[group.length - 1]; // newest photo fronts the stack
      const count = group.length;

      // Stacked-cards look when several photos share the spot, plus a badge.
      const stackBehind =
        count > 1
          ? `<div class="absolute inset-0 -rotate-6 rounded-2xl border border-white/40 bg-slate-800 shadow-xl"></div>
             <div class="absolute inset-0 rotate-3 rounded-2xl border border-white/40 bg-slate-700 shadow-xl"></div>`
          : "";
      const badge =
        count > 1
          ? `<div class="absolute -right-2 -top-2 z-10 flex h-6 min-w-6 items-center justify-center rounded-full bg-white px-1 text-xs font-bold text-slate-950 shadow-lg">${count}</div>`
          : "";

      const marker = L.marker(cover.position, {
        icon: L.divIcon({
          className: "photo-marker",
          html: `
            <div class="relative h-16 w-16 cursor-pointer">
              ${stackBehind}
              <div class="absolute inset-0 flex items-center justify-center overflow-hidden rounded-2xl border border-white/70 bg-slate-900 shadow-2xl ring-4 ring-slate-950">
                <img src="${cover.url}" alt="" class="h-full w-full object-cover" />
              </div>
              ${badge}
            </div>
          `,
          iconSize: [64, 64],
          iconAnchor: [32, 32],
        }),
      });

      marker.on("click", () => onOpenGroupRef.current(group));
      marker.addTo(markerLayerRef.current!);
    }

    if (photos.length) {
      mapRef.current.panTo(photos[photos.length - 1].position, {
        animate: true,
        duration: 0.5,
      });
    }
  }, [photos]);

  return (
    <div
      ref={mapContainerRef}
      className="leaflet-container absolute inset-0"
      role="region"
      aria-label="Map"
    />
  );
}
