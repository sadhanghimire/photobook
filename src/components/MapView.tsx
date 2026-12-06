"use client";

import L from "leaflet";
import { useEffect, useRef } from "react";
import type { Photo } from "@/lib/photos";
import { createDimLayer, updateDimLayer } from "@/lib/highlight";
import type { CountryFeature } from "@/lib/geo";

type MapViewProps = {
  photos: Photo[];
  /** Countries the user has been to — shown brighter than the rest of the map. */
  visitedCountries: CountryFeature[];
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
  visitedCountries,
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
  const visitedCountriesRef = useRef(visitedCountries);
  const dimLayerRef = useRef<L.Polygon | null>(null);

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

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);

    mapRef.current = map;
    markerLayerRef.current = L.layerGroup().addTo(map);

    // Dims everything except visited countries. It sits in the overlay pane
    // (400): above the tiles, below the photo markers (600).
    dimLayerRef.current = createDimLayer(visitedCountriesRef.current).addTo(map);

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
    };

    window.addEventListener("resize", handleResize);

    return () => {
      map.off("moveend", reportCenter);
      map.remove();
      dimLayerRef.current = null;
      mapRef.current = null;
      markerLayerRef.current = null;
      window.removeEventListener("resize", handleResize);
    };
  }, []);

  useEffect(() => {
    visitedCountriesRef.current = visitedCountries;
    if (dimLayerRef.current) updateDimLayer(dimLayerRef.current, visitedCountries);
  }, [visitedCountries]);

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
                <img src="${cover.thumbUrl}" alt="" class="h-full w-full object-cover" />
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
