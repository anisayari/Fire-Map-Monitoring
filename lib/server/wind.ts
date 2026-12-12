import "server-only";
import type { MonitoredCountry } from "@/lib/countries";
import { filterToCountry } from "@/lib/server/country-geometry";
import type { WindPayload, WindPoint } from "@/lib/types";
import { readUtcTime, type Bbox } from "@/lib/map-layers";

interface OpenMeteoCurrent {
  time?: unknown;
  wind_speed_10m?: unknown;
  wind_direction_10m?: unknown;
  wind_gusts_10m?: unknown;
}

interface OpenMeteoLocation {
  current?: OpenMeteoCurrent;
}

interface CacheEntry {
  expiresAt: number;
  payload: WindPayload;
}

const SOURCE_URL = "https://open-meteo.com/en/docs";
const API_URL = "https://api.open-meteo.com/v1/forecast";
const GRID_COLUMNS = 9;
const GRID_ROWS = 7;
const CACHE_DURATION_MS = 5 * 60 * 1_000;
const MAX_CACHE_ENTRIES = 128;
const cache = new Map<string, CacheEntry>();
const pending = new Map<string, Promise<WindPayload>>();

function pruneCache(now: number): void {
  for (const [key, entry] of cache) {
    if (entry.expiresAt <= now) cache.delete(key);
  }
  while (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value as string | undefined;
    if (!oldestKey) break;
    cache.delete(oldestKey);
  }
}

function numberValue(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function buildGrid(bbox: Bbox): Array<{ latitude: number; longitude: number }> {
  const [west, south, east, north] = bbox;
  const points: Array<{ latitude: number; longitude: number }> = [];
  for (let row = 0; row < GRID_ROWS; row += 1) {
    const latitude = south + ((north - south) * row) / (GRID_ROWS - 1);
    for (let column = 0; column < GRID_COLUMNS; column += 1) {
      const longitude = west + ((east - west) * column) / (GRID_COLUMNS - 1);
      points.push({ latitude, longitude });
    }
  }
  return points;
}

function cacheKey(country: MonitoredCountry, bbox: Bbox): string {
  return [country.code, ...bbox.map((value) => value.toFixed(5))].join(":");
}

function errorPayload(
  country: MonitoredCountry,
  detail: string,
): WindPayload {
  const generatedAt = new Date().toISOString();
  return {
    generatedAt,
    countryCode: country.code,
    state: "error",
    detail,
    points: [],
    source: {
      id: "open-meteo-wind",
      label: "Vent à 10 m",
      provider: "Open-Meteo",
      state: "error",
      detail,
      lastAcquisition: null,
      url: SOURCE_URL,
    },
  };
}

async function loadWindField(
  country: MonitoredCountry,
  bbox: Bbox,
): Promise<WindPayload> {
  const requestedPoints = await filterToCountry(buildGrid(bbox), country);
  if (requestedPoints.length === 0) {
    return errorPayload(country, "Aucun point météo dans la zone visible.");
  }

  const params = new URLSearchParams({
    latitude: requestedPoints
      .map((point) => point.latitude.toFixed(5))
      .join(","),
    longitude: requestedPoints
      .map((point) => point.longitude.toFixed(5))
      .join(","),
    current: "wind_speed_10m,wind_direction_10m,wind_gusts_10m",
    wind_speed_unit: "kmh",
    timezone: "UTC",
    forecast_days: "1",
  });
  const response = await fetch(`${API_URL}?${params}`, {
    cache: "no-store",
    headers: {
      Accept: "application/json",
      "User-Agent":
        "Fire-Map-Monitoring/1.0 (+https://github.com/anisayari/Fire-Map-Monitoring)",
    },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    throw new Error(`Open-Meteo HTTP ${response.status}`);
  }

  const raw = (await response.json()) as OpenMeteoLocation | OpenMeteoLocation[];
  const locations = Array.isArray(raw) ? raw : [raw];
  const points: WindPoint[] = [];
  let lastAcquisition: string | null = null;
  for (let index = 0; index < requestedPoints.length; index += 1) {
    const current = locations[index]?.current;
    const speedKmh = numberValue(current?.wind_speed_10m);
    const directionDegrees = numberValue(current?.wind_direction_10m);
    const observedAt = readUtcTime(current?.time);
    if (!observedAt || speedKmh === null || speedKmh < 0 || directionDegrees === null ||
        directionDegrees < 0 || directionDegrees > 360) continue;
    if (!lastAcquisition || observedAt > lastAcquisition) lastAcquisition = observedAt;
    const gustKmh = numberValue(current?.wind_gusts_10m);
    points.push({
      id: `wind-${index}`,
      latitude: requestedPoints[index].latitude,
      longitude: requestedPoints[index].longitude,
      speedKmh,
      gustKmh: gustKmh !== null && gustKmh >= 0 ? gustKmh : null,
      directionDegrees,
      observedAt,
    });
  }

  if (!points.length) {
    return errorPayload(country, "Aucune mesure de vent valide pour la zone visible.");
  }
  const generatedAt = new Date().toISOString();
  const detail = `${points.length} vecteurs réels · vent à 10 m · modèle actualisé Open-Meteo`;
  return {
    generatedAt,
    countryCode: country.code,
    state: "ready",
    detail,
    points,
    source: {
      id: "open-meteo-wind",
      label: "Vent à 10 m",
      provider: "Open-Meteo",
      state: "ready",
      detail,
      lastAcquisition,
      url: SOURCE_URL,
    },
  };
}

export async function getWindField(
  country: MonitoredCountry,
  bbox: Bbox,
): Promise<WindPayload> {
  const key = cacheKey(country, bbox);
  const cached = cache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.payload;
  const currentRequest = pending.get(key);
  if (currentRequest) return currentRequest;

  const request = loadWindField(country, bbox)
    .then((payload) => {
      if (payload.state !== "ready") return payload;
      pruneCache(Date.now());
      cache.set(key, {
        expiresAt: Date.now() + CACHE_DURATION_MS,
        payload,
      });
      return payload;
    })
    .catch((error: unknown) =>
      errorPayload(
        country,
        error instanceof Error
          ? `Vent indisponible · ${error.message}`
          : "Vent temporairement indisponible.",
      ),
    )
    .finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}
