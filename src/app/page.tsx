"use client";

import dynamic from "next/dynamic";
import { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import * as exifr from "exifr";
import { listPhotos, uploadPhoto, type Photo } from "@/lib/photos";
import { cellKey, listVisits, recordVisit, type Visit } from "@/lib/visits";
import { findCountry, loadCountries, type CountryFeature } from "@/lib/geo";
import { signOut } from "@/components/AuthGate";
import PhotoLightbox from "@/components/PhotoLightbox";
import type { MapStyle } from "@/components/MapView";

type LatLng = [number, number];

const MAP_STYLE_ORDER: MapStyle[] = ["fog", "reveal", "plain"];
const MAP_STYLE_LABEL: Record<MapStyle, string> = {
  fog: "🌫️ Fog",
  reveal: "🛰️ Reveal",
  plain: "🗺️ Plain",
};

function isMapStyle(value: string | null): value is MapStyle {
  return value === "fog" || value === "reveal" || value === "plain";
}

// 🔹 Pull GPS + capture date out of an image's EXIF, if present.
async function extractExif(
  file: File
): Promise<{ position: LatLng | null; takenAt: string | null }> {
  try {
    const data = await exifr.parse(file, { gps: true, pick: ["DateTimeOriginal"] });

    let position: LatLng | null = null;
    if (
      data &&
      typeof data.latitude === "number" &&
      typeof data.longitude === "number" &&
      !(data.latitude === 0 && data.longitude === 0)
    ) {
      position = [data.latitude, data.longitude];
    }

    const takenAt =
      data?.DateTimeOriginal instanceof Date
        ? data.DateTimeOriginal.toISOString()
        : null;

    return { position, takenAt };
  } catch (err) {
    console.warn("EXIF extraction failed:", err);
    return { position: null, takenAt: null };
  }
}

const MapView = dynamic(() => import("@/components/MapView"), { ssr: false });

export default function Home() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [visits, setVisits] = useState<Visit[]>([]);
  const [countries, setCountries] = useState<CountryFeature[]>([]);
  // Lazy init so the stored preference applies on first render. On the
  // server there's no localStorage; the button suppresses the (harmless)
  // hydration diff when the stored value isn't the default.
  const [mapStyle, setMapStyle] = useState<MapStyle>(() => {
    if (typeof window === "undefined") return "fog";
    const stored = localStorage.getItem("map-style");
    if (isMapStyle(stored)) return stored;
    // Migrate the old boolean fog toggle.
    return localStorage.getItem("fog-enabled") === "false" ? "plain" : "fog";
  });
  const [currentLocation, setCurrentLocation] = useState<LatLng | null>(null);
  const [status, setStatus] = useState<string | null>("Loading photos…");
  const [openGroup, setOpenGroup] = useState<Photo[] | null>(null);

  const currentLocationRef = useRef<LatLng | null>(null);
  const mapCenterRef = useRef<LatLng>([20, 0]);
  const visitsRef = useRef<Visit[]>([]);

  useEffect(() => {
    visitsRef.current = visits;
  }, [visits]);

  // 🔹 Being somewhere unlocks it. Deduped by grid cell, so this is safe to
  // call on every location fix.
  const maybeRecordVisit = (position: LatLng) => {
    const key = cellKey(position);
    if (visitsRef.current.some((v) => v.cell === key)) return;

    recordVisit(position)
      .then((visit) => {
        if (!visit) return;
        setVisits((current) =>
          current.some((v) => v.cell === visit.cell) ? current : [...current, visit]
        );
      })
      .catch((err) => {
        console.warn("Could not record visit:", err?.message ?? err);
      });
  };

  // 🔹 Get device GPS (fresh reading).
  const getFreshLocation = () => {
    if (!navigator.geolocation) {
      return Promise.resolve<LatLng | null>(null);
    }

    return new Promise<LatLng | null>((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const next: LatLng = [position.coords.latitude, position.coords.longitude];
          currentLocationRef.current = next;
          setCurrentLocation(next);
          maybeRecordVisit(next);
          resolve(next);
        },
        () => resolve(null),
        { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 }
      );
    });
  };

  // 🔹 Keep watching the location while the app is open, so moving around
  // (a walk, a drive) keeps unlocking new spots without reopening the app.
  useEffect(() => {
    if (!navigator.geolocation) return;

    const watchId = navigator.geolocation.watchPosition(
      (position) => {
        const next: LatLng = [position.coords.latitude, position.coords.longitude];
        // Only record — don't recenter the map on every fix while browsing.
        currentLocationRef.current = next;
        maybeRecordVisit(next);
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 30000 }
    );

    return () => navigator.geolocation.clearWatch(watchId);
  }, []);

  // 🔹 Load stored photos, unlocked areas, country borders, and an initial
  // location on mount.
  useEffect(() => {
    void getFreshLocation();

    loadCountries()
      .then(setCountries)
      .catch((err) => {
        console.warn("Failed to load country borders:", err?.message ?? err);
      });

    listVisits()
      .then(setVisits)
      .catch((err) => {
        console.warn("Failed to load visits:", err?.message ?? err);
      });

    listPhotos()
      .then((stored) => {
        setPhotos(stored);
        setStatus(null);
      })
      .catch((err) => {
        // Supabase errors are plain objects that log as "{}", so pull the
        // useful fields out explicitly.
        console.error("Failed to load photos:", err?.message ?? err, err?.hint ?? "");
        setStatus(
          err?.code === "PGRST205"
            ? "Database not set up yet — run supabase/schema.sql in the Supabase SQL Editor."
            : "Could not load photos. Check your Supabase setup."
        );
      });
  }, []);

  // 🔹 Where should a photo with no embedded GPS go?
  const resolvePosition = async (): Promise<LatLng> => {
    const fresh = await getFreshLocation();
    return fresh ?? currentLocationRef.current ?? mapCenterRef.current;
  };

  const handleCenterChange = (center: LatLng) => {
    mapCenterRef.current = center;
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = ""; // allow re-selecting the same file
    if (!files.length) return;

    let done = 0;
    for (const file of files) {
      setStatus(`Uploading ${++done}/${files.length}…`);

      try {
        // Photos taken through the camera usually have GPS stripped, so we
        // fall back to a live geolocation reading captured right now.
        const { position: exifPos, takenAt } = await extractExif(file);
        const position = exifPos ?? (await resolvePosition());

        const photo = await uploadPhoto(file, position, takenAt);
        setPhotos((current) => [...current, photo]);
      } catch (err) {
        console.error("Upload failed:", err);
        setStatus(`Upload failed for ${file.name}.`);
        return;
      }
    }

    setStatus(null);
  };

  const cycleMapStyle = () => {
    setMapStyle((current) => {
      const next =
        MAP_STYLE_ORDER[(MAP_STYLE_ORDER.indexOf(current) + 1) % MAP_STYLE_ORDER.length];
      localStorage.setItem("map-style", next);
      return next;
    });
  };

  // Every photo spot and every visited spot clears the fog around it.
  const unlocked = useMemo<LatLng[]>(
    () => [...photos.map((p) => p.position), ...visits.map((v) => v.position)],
    [photos, visits]
  );

  const exploredCount = useMemo(
    () => new Set(unlocked.map((p) => cellKey(p))).size,
    [unlocked]
  );

  // Setting foot anywhere in a country unlocks the whole country when
  // zoomed out.
  const visitedCountries = useMemo(() => {
    if (!countries.length) return [];
    const byId = new Map<string, CountryFeature>();
    for (const point of unlocked) {
      const country = findCountry(countries, point);
      if (country) byId.set(country.id, country);
    }
    return [...byId.values()];
  }, [countries, unlocked]);

  return (
    <main className="relative min-h-[100dvh] overflow-hidden bg-slate-950">
      <MapView
        photos={photos}
        unlocked={unlocked}
        visitedCountries={visitedCountries}
        mapStyle={mapStyle}
        currentLocation={currentLocation}
        onCenterChange={handleCenterChange}
        onOpenGroup={setOpenGroup}
      />

      {openGroup && (
        <PhotoLightbox photos={openGroup} onClose={() => setOpenGroup(null)} />
      )}

      <div className="absolute right-4 top-4 z-[1000] flex gap-2">
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="rounded-full border border-white/15 bg-slate-950/80 px-4 py-2 text-sm font-medium text-white shadow-lg backdrop-blur transition hover:bg-slate-900"
        >
          Upload pictures
        </button>
        <button
          type="button"
          onClick={cycleMapStyle}
          suppressHydrationWarning
          className="rounded-full border border-white/15 bg-slate-950/80 px-4 py-2 text-sm font-medium text-white shadow-lg backdrop-blur transition hover:bg-slate-900"
        >
          {MAP_STYLE_LABEL[mapStyle]}
        </button>
        <button
          type="button"
          onClick={() => void signOut()}
          className="rounded-full border border-white/15 bg-slate-950/80 px-4 py-2 text-sm font-medium text-white shadow-lg backdrop-blur transition hover:bg-slate-900"
        >
          Sign out
        </button>
      </div>

      <div className="absolute bottom-4 left-4 z-[1000] rounded-full border border-white/15 bg-slate-950/80 px-4 py-2 text-sm text-white shadow-lg backdrop-blur">
        🌍 {visitedCountries.length}{" "}
        {visitedCountries.length === 1 ? "country" : "countries"} ·{" "}
        {exploredCount} {exploredCount === 1 ? "place" : "places"} explored
      </div>

      {status && (
        <div className="absolute left-4 top-4 z-[1000] rounded-full border border-white/15 bg-slate-950/80 px-4 py-2 text-sm text-white shadow-lg backdrop-blur">
          {status}
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        multiple
        className="hidden"
        onChange={handleFileChange}
      />
    </main>
  );
}
