import { supabase } from "./supabase";

/** A visited spot that permanently unlocks its surrounding area on the map. */
export type Visit = {
  id: string;
  cell: string;
  position: [number, number]; // [lat, lng]
  firstVisitedAt: string;
};

/**
 * The world is snapped to a grid so each spot only needs one row: 0.01° is
 * roughly 1 km at the equator — fine enough that walking around a city
 * carves a street-level trail, coarse enough that GPS jitter while standing
 * still doesn't pile up rows.
 */
const CELL_DEG = 0.01;

export function cellKey([lat, lng]: [number, number]): string {
  const snap = (value: number) => (Math.floor(value / CELL_DEG) * CELL_DEG).toFixed(2);
  return `${snap(lat)},${snap(lng)}`;
}

/** Shape of a row in the `visits` table. */
type VisitRow = {
  id: string;
  cell: string;
  lat: number;
  lng: number;
  first_visited_at: string;
};

function rowToVisit(row: VisitRow): Visit {
  return {
    id: row.id,
    cell: row.cell,
    position: [row.lat, row.lng],
    firstVisitedAt: row.first_visited_at,
  };
}

/** Load every unlocked area, oldest first. */
export async function listVisits(): Promise<Visit[]> {
  const { data, error } = await supabase
    .from("visits")
    .select("id, cell, lat, lng, first_visited_at")
    .order("first_visited_at", { ascending: true });

  if (error) throw error;
  return (data as VisitRow[]).map(rowToVisit);
}

/**
 * Unlock the area around a position. Returns the new Visit, or null if that
 * grid cell was already unlocked (the unique (user_id, cell) key rejects it).
 */
export async function recordVisit(position: [number, number]): Promise<Visit | null> {
  const { data, error } = await supabase
    .from("visits")
    .insert({
      cell: cellKey(position),
      lat: position[0],
      lng: position[1],
    })
    .select("id, cell, lat, lng, first_visited_at")
    .single();

  if (error) {
    if (error.code === "23505") return null; // already unlocked
    throw error;
  }

  return rowToVisit(data as VisitRow);
}
