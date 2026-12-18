export interface PlaceMatch {
  id: string;
  name: string;
  displayName: string;
  stateName: string;
  lon: number;
  lat: number;
  bbox: [number, number, number, number];
}

export interface SelectedLocationInfo {
  label: string;
  stateName: string;
  lon: number;
  lat: number;
  bbox: [number, number, number, number];
  accuracyMeters?: number;
  source: "gps" | "search" | "coords";
}

interface GazetteerEntry {
  id: string;
  name: string;
  stateName: string;
  lon: number;
  lat: number;
  aliases?: string[];
}

const INDIA_GAZETTEER: GazetteerEntry[] = [
  { id: "nagpur", name: "Nagpur", stateName: "Maharashtra", lon: 79.0882, lat: 21.1458, aliases: ["nagpur-wardha"] },
  { id: "wardha", name: "Wardha", stateName: "Maharashtra", lon: 78.6022, lat: 20.7453, aliases: ["vidarbha"] },
  { id: "amravati", name: "Amravati", stateName: "Maharashtra", lon: 77.7523, lat: 20.932 },
  { id: "nashik", name: "Nashik", stateName: "Maharashtra", lon: 73.7898, lat: 19.9975 },
  { id: "pune", name: "Pune", stateName: "Maharashtra", lon: 73.8567, lat: 18.5204 },
  { id: "mumbai", name: "Mumbai", stateName: "Maharashtra", lon: 72.8777, lat: 19.076 },
  { id: "ludhiana", name: "Ludhiana", stateName: "Punjab", lon: 75.8573, lat: 30.901, aliases: ["doaba"] },
  { id: "chandigarh", name: "Chandigarh", stateName: "Chandigarh", lon: 76.7794, lat: 30.7333 },
  { id: "guntur", name: "Guntur", stateName: "Andhra Pradesh", lon: 80.4365, lat: 16.3067, aliases: ["krishna delta"] },
  { id: "indore", name: "Indore", stateName: "Madhya Pradesh", lon: 75.8577, lat: 22.7196, aliases: ["malwa"] },
  { id: "bhopal", name: "Bhopal", stateName: "Madhya Pradesh", lon: 77.4126, lat: 23.2599 },
  { id: "hyderabad", name: "Hyderabad", stateName: "Telangana", lon: 78.4867, lat: 17.385 },
  { id: "bengaluru", name: "Bengaluru", stateName: "Karnataka", lon: 77.5946, lat: 12.9716, aliases: ["bangalore"] },
  { id: "chennai", name: "Chennai", stateName: "Tamil Nadu", lon: 80.2707, lat: 13.0827 },
  { id: "delhi", name: "New Delhi", stateName: "Delhi", lon: 77.209, lat: 28.6139 },
  { id: "jaipur", name: "Jaipur", stateName: "Rajasthan", lon: 75.7873, lat: 26.9124 },
  { id: "ahmedabad", name: "Ahmedabad", stateName: "Gujarat", lon: 72.5714, lat: 23.0225 },
  { id: "lucknow", name: "Lucknow", stateName: "Uttar Pradesh", lon: 80.9462, lat: 26.8467 },
  { id: "patna", name: "Patna", stateName: "Bihar", lon: 85.1376, lat: 25.5941 },
  { id: "kolkata", name: "Kolkata", stateName: "West Bengal", lon: 88.3639, lat: 22.5726 },
  { id: "raipur", name: "Raipur", stateName: "Chhattisgarh", lon: 81.6296, lat: 21.2514 },
];

const reverseCache = new Map<string, string>();

export function formatCoordinates(lon: number, lat: number, decimals = 4): string {
  const lonDir = lon >= 0 ? "E" : "W";
  const latDir = lat >= 0 ? "N" : "S";
  return `${Math.abs(lon).toFixed(decimals)}°${lonDir}, ${Math.abs(lat).toFixed(decimals)}°${latDir}`;
}

export function bboxAroundPoint(
  lon: number,
  lat: number,
  halfSpanDeg = 0.08,
): [number, number, number, number] {
  const minLon = Math.max(-180, lon - halfSpanDeg);
  const minLat = Math.max(-85, lat - halfSpanDeg);
  const maxLon = Math.min(180, lon + halfSpanDeg);
  const maxLat = Math.min(85, lat + halfSpanDeg);
  return [
    Number(minLon.toFixed(4)),
    Number(minLat.toFixed(4)),
    Number(Math.max(maxLon, minLon + 0.01).toFixed(4)),
    Number(Math.max(maxLat, minLat + 0.01).toFixed(4)),
  ];
}

function haversineKm(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function describeOfflineLocation(lon: number, lat: number): string {
  let nearest: GazetteerEntry | null = null;
  let bestKm = Infinity;
  for (const entry of INDIA_GAZETTEER) {
    const d = haversineKm(lon, lat, entry.lon, entry.lat);
    if (d < bestKm) {
      bestKm = d;
      nearest = entry;
    }
  }
  if (nearest && bestKm <= 120) {
    if (bestKm < 8) {
      return `${nearest.name}, ${nearest.stateName}, India`;
    }
    return `Near ${nearest.name}, ${nearest.stateName} (${Math.round(bestKm)} km)`;
  }
  return formatCoordinates(lon, lat, 3);
}

export function parseCoordinateQuery(raw: string): PlaceMatch | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Match "lon°E, lat°N" or "lat°N, lon°E"
  const degMatch = trimmed.match(
    /^(-?\d+(?:\.\d+)?)\s*°?\s*([NSEW])\s*[,\s]+\s*(-?\d+(?:\.\d+)?)\s*°?\s*([NSEW])$/i,
  );
  if (degMatch) {
    const v1 = Number(degMatch[1]);
    const d1 = degMatch[2].toUpperCase();
    const v2 = Number(degMatch[3]);
    const d2 = degMatch[4].toUpperCase();
    let lon: number | null = null;
    let lat: number | null = null;
    if ((d1 === "E" || d1 === "W") && (d2 === "N" || d2 === "S")) {
      lon = d1 === "W" ? -Math.abs(v1) : Math.abs(v1);
      lat = d2 === "S" ? -Math.abs(v2) : Math.abs(v2);
    } else if ((d1 === "N" || d1 === "S") && (d2 === "E" || d2 === "W")) {
      lat = d1 === "S" ? -Math.abs(v1) : Math.abs(v1);
      lon = d2 === "W" ? -Math.abs(v2) : Math.abs(v2);
    }
    if (
      lon !== null &&
      lat !== null &&
      lon >= -180 &&
      lon <= 180 &&
      lat >= -85 &&
      lat <= 85
    ) {
      const label = formatCoordinates(lon, lat, 4);
      return {
        id: `coords-${lon.toFixed(4)}-${lat.toFixed(4)}`,
        name: label,
        displayName: `Coordinates (${label})`,
        stateName: describeOfflineLocation(lon, lat),
        lon,
        lat,
        bbox: bboxAroundPoint(lon, lat),
      };
    }
  }

  // Standard "lat, lon" numeric input
  const numMatch = trimmed.match(/^(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)$/);
  if (numMatch) {
    const lat = Number(numMatch[1]);
    const lon = Number(numMatch[2]);
    if (
      Number.isFinite(lat) &&
      Number.isFinite(lon) &&
      lat >= -85 &&
      lat <= 85 &&
      lon >= -180 &&
      lon <= 180
    ) {
      const label = formatCoordinates(lon, lat, 4);
      return {
        id: `coords-${lon.toFixed(4)}-${lat.toFixed(4)}`,
        name: label,
        displayName: `Coordinates (${label})`,
        stateName: describeOfflineLocation(lon, lat),
        lon,
        lat,
        bbox: bboxAroundPoint(lon, lat),
      };
    }
  }

  return null;
}

function searchOfflineGazetteer(query: string): PlaceMatch[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return INDIA_GAZETTEER.filter(
    (entry) =>
      entry.name.toLowerCase().includes(q) ||
      entry.stateName.toLowerCase().includes(q) ||
      entry.aliases?.some((a) => a.toLowerCase().includes(q)),
  )
    .slice(0, 5)
    .map((entry) => ({
      id: `gazetteer-${entry.id}`,
      name: entry.name,
      displayName: `${entry.name}, ${entry.stateName}, India`,
      stateName: entry.stateName,
      lon: entry.lon,
      lat: entry.lat,
      bbox: bboxAroundPoint(entry.lon, entry.lat),
    }));
}

function clampBboxToBackendLimit(
  rawBbox: [number, number, number, number],
  centerLon: number,
  centerLat: number,
): [number, number, number, number] {
  const [minLon, minLat, maxLon, maxLat] = rawBbox;
  if (
    maxLon - minLon > 4.5 ||
    maxLat - minLat > 4.5 ||
    maxLon - minLon < 0.01 ||
    maxLat - minLat < 0.01
  ) {
    return bboxAroundPoint(centerLon, centerLat, 0.08);
  }
  return [
    Number(minLon.toFixed(4)),
    Number(minLat.toFixed(4)),
    Number(maxLon.toFixed(4)),
    Number(maxLat.toFixed(4)),
  ];
}

export async function searchPlaces(
  query: string,
  signal?: AbortSignal,
  allowNetwork = true,
): Promise<PlaceMatch[]> {
  const coordMatch = parseCoordinateQuery(query);
  if (coordMatch) {
    return [coordMatch];
  }

  const trimmed = query.trim();
  if (trimmed.length < 2) {
    return [];
  }

  const offlineMatches = searchOfflineGazetteer(trimmed);
  if (!allowNetwork) {
    return offlineMatches;
  }

  try {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=5&q=${encodeURIComponent(trimmed)}`;
    const res = await fetch(url, {
      headers: { Accept: "application/json" },
      signal,
    });
    if (!res.ok) {
      return offlineMatches;
    }
    const rows = (await res.json()) as Array<{
      place_id: number;
      display_name: string;
      name?: string;
      lat: string;
      lon: string;
      boundingbox?: [string, string, string, string];
      address?: {
        city?: string;
        town?: string;
        village?: string;
        county?: string;
        state_district?: string;
        state?: string;
        country?: string;
      };
    }>;

    const remoteMatches: PlaceMatch[] = [];
    for (const row of rows) {
      const lon = Number(row.lon);
      const lat = Number(row.lat);
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;

      const addr = row.address ?? {};
      const primary =
        row.name ||
        addr.city ||
        addr.town ||
        addr.village ||
        addr.state_district ||
        addr.county ||
        row.display_name.split(",")[0]?.trim() ||
        formatCoordinates(lon, lat, 3);
      const stateName = addr.state || addr.country || "Selected location";
      const parts = [primary, addr.state, addr.country].filter(
        (p, idx, arr): p is string => Boolean(p) && arr.indexOf(p) === idx,
      );

      let bbox = bboxAroundPoint(lon, lat, 0.08);
      if (row.boundingbox && row.boundingbox.length === 4) {
        const sLat = Number(row.boundingbox[0]);
        const nLat = Number(row.boundingbox[1]);
        const wLon = Number(row.boundingbox[2]);
        const eLon = Number(row.boundingbox[3]);
        if (
          [sLat, nLat, wLon, eLon].every((n) => Number.isFinite(n)) &&
          eLon > wLon &&
          nLat > sLat
        ) {
          bbox = clampBboxToBackendLimit([wLon, sLat, eLon, nLat], lon, lat);
        }
      }

      remoteMatches.push({
        id: `nominatim-${row.place_id}`,
        name: primary,
        displayName: parts.join(", ") || row.display_name,
        stateName,
        lon,
        lat,
        bbox,
      });
    }

    return remoteMatches.length > 0 ? remoteMatches : offlineMatches;
  } catch {
    return offlineMatches;
  }
}

export async function reverseGeocodeLocation(
  lon: number,
  lat: number,
  signal?: AbortSignal,
  allowNetwork = true,
): Promise<string> {
  const key = `${lon.toFixed(2)},${lat.toFixed(2)}`;
  const cached = reverseCache.get(key);
  if (cached) return cached;

  const fallback = describeOfflineLocation(lon, lat);
  if (!allowNetwork) {
    return fallback;
  }

  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
      lat.toFixed(5),
    )}&lon=${encodeURIComponent(lon.toFixed(5))}&zoom=10`;
    const res = await fetch(url, {
      headers: { Accept: "application/json" },
      signal,
    });
    if (!res.ok) {
      return fallback;
    }
    const data = (await res.json()) as {
      name?: string;
      display_name?: string;
      address?: {
        village?: string;
        town?: string;
        city?: string;
        suburb?: string;
        county?: string;
        state_district?: string;
        state?: string;
        country?: string;
      };
    };

    const addr = data.address ?? {};
    const locality =
      addr.city ||
      addr.town ||
      addr.village ||
      addr.suburb ||
      addr.state_district ||
      addr.county ||
      data.name;
    const parts = [locality, addr.state, addr.country].filter(
      (p, idx, arr): p is string => Boolean(p) && arr.indexOf(p) === idx,
    );
    const resolved =
      parts.length > 0
        ? parts.join(", ")
        : data.display_name?.split(",").slice(0, 3).join(",").trim() || fallback;

    reverseCache.set(key, resolved);
    return resolved;
  } catch {
    return fallback;
  }
}
