import "server-only";
import type { MonitoredCountry } from "@/lib/countries";
import type {
  AircraftTrackPoint,
  AircraftPayload,
  LiveAircraft,
} from "@/lib/types";
import { filterToCountry } from "@/lib/server/country-geometry";

interface AdsbAircraft {
  hex?: unknown;
  flight?: unknown;
  r?: unknown;
  t?: unknown;
  category?: unknown;
  lat?: unknown;
  lon?: unknown;
  alt_baro?: unknown;
  alt_geom?: unknown;
  gs?: unknown;
  track?: unknown;
  baro_rate?: unknown;
  geom_rate?: unknown;
  squawk?: unknown;
  emergency?: unknown;
  seen_pos?: unknown;
  seen?: unknown;
  dbFlags?: unknown;
}

interface AdsbResponse {
  now?: unknown;
  ac?: AdsbAircraft[];
  aircraft?: AdsbAircraft[];
}

interface CacheEntry {
  expiresAt: number;
  payload: AircraftPayload;
}

interface TrackHistory {
  lastSeenAt: number;
  points: AircraftTrackPoint[];
}

const SOURCE_URL = "https://api.adsb.lol/";
const FRANCE_COVERAGE_POINTS = [
  { latitude: 48.2, longitude: -1.3, radiusNm: 250 },
  { latitude: 48, longitude: 5, radiusNm: 250 },
  { latitude: 44.3, longitude: -0.2, radiusNm: 250 },
  { latitude: 44.1, longitude: 6, radiusNm: 250 },
] as const;

const FIRE_TYPE_CODES = new Set(["CL2T", "CL21", "AT8T", "AT80"]);
const SECURITY_TYPE_CODES = new Set([
  "DH8D",
  "BE20",
  "EC45",
  "H145",
  "EC35",
  "H135",
]);
const HELICOPTER_TYPE_CODES = new Set([
  "A109",
  "A139",
  "A169",
  "A189",
  "AS50",
  "AS55",
  "AS65",
  "B06",
  "B212",
  "B412",
  "EC20",
  "EC25",
  "EC30",
  "EC35",
  "EC45",
  "EC55",
  "H125",
  "H135",
  "H145",
  "H160",
  "H225",
  "R22",
  "R44",
  "S64",
  "S76",
  "S92",
]);
const FIRE_CALLSIGN = /^(PELIC|MILAN|BENGA|ICARE|DRAGO)/i;
const SECURITY_REGISTRATION = /^F-ZB/i;

const cache = new Map<string, CacheEntry>();
const pending = new Map<string, Promise<AircraftPayload>>();
const trackHistories = new Map<string, TrackHistory>();
const TRACK_RETENTION_MS = 90 * 60 * 1_000;
const TRACK_RESET_GAP_MS = 10 * 60 * 1_000;
const MAX_TRACK_POINTS = 180;

function stringValue(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toUpperCase();
  return normalized || null;
}

function numberValue(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function responseTimestamp(value: unknown): number {
  const numeric = numberValue(value);
  if (numeric === null) return Date.now();
  return numeric > 10_000_000_000 ? numeric : numeric * 1_000;
}

function cacheDurationMs(): number {
  const requested = Number(process.env.AIRCRAFT_CACHE_SECONDS ?? 15);
  const seconds = Number.isFinite(requested)
    ? Math.min(300, Math.max(15, requested))
    : 15;
  return seconds * 1_000;
}

function apiBaseUrl(): string {
  return (process.env.ADSBLOL_API_BASE_URL?.trim() || "https://api.adsb.lol")
    .replace(/\/+$/, "");
}

function isFeedEnabled(): boolean {
  return process.env.AIRCRAFT_FEED_ENABLED?.trim().toLowerCase() !== "false";
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function classifyAircraft(
  item: AdsbAircraft,
  typeCode: string | null,
  callsign: string | null,
  registration: string | null,
) {
  const emitterCategory = stringValue(item.category);
  const flags = numberValue(item.dbFlags) ?? 0;
  const isMilitary = (flags & 1) === 1;
  const isHelicopter =
    emitterCategory === "A7" ||
    Boolean(typeCode && HELICOPTER_TYPE_CODES.has(typeCode));
  const isFirefighting =
    Boolean(typeCode && FIRE_TYPE_CODES.has(typeCode)) ||
    Boolean(callsign && FIRE_CALLSIGN.test(callsign)) ||
    Boolean(
      registration &&
        SECURITY_REGISTRATION.test(registration) &&
        typeCode &&
        SECURITY_TYPE_CODES.has(typeCode),
    );
  const isCivil = !isMilitary && !isFirefighting && !isHelicopter;
  const category = isFirefighting
    ? ("firefighting" as const)
    : isHelicopter
      ? ("helicopter" as const)
      : ("civil" as const);

  return { category, isCivil, isFirefighting, isHelicopter, isMilitary };
}

function normalizeAircraft(
  item: AdsbAircraft,
  generatedAt: number,
): LiveAircraft | null {
  const hex = stringValue(item.hex)?.replace(/^~/, "");
  const latitude = numberValue(item.lat);
  const longitude = numberValue(item.lon);
  const isOnGround = item.alt_baro === "ground";
  if (!hex || latitude === null || longitude === null || isOnGround) return null;

  const seenSeconds = Math.max(
    0,
    numberValue(item.seen_pos) ?? numberValue(item.seen) ?? 0,
  );
  if (seenSeconds > 90) return null;

  const callsign = stringValue(item.flight);
  const registration = stringValue(item.r);
  const typeCode = stringValue(item.t);
  const classification = classifyAircraft(
    item,
    typeCode,
    callsign,
    registration,
  );
  if (
    !classification.isFirefighting &&
    !classification.isHelicopter &&
    !classification.isCivil
  ) {
    return null;
  }

  return {
    id: `adsb-${hex}`,
    hex,
    callsign,
    registration,
    typeCode,
    latitude,
    longitude,
    altitudeFeet:
      numberValue(item.alt_baro) ?? numberValue(item.alt_geom) ?? null,
    speedKnots: numberValue(item.gs),
    trackDegrees: numberValue(item.track),
    verticalRateFeetPerMinute:
      numberValue(item.baro_rate) ?? numberValue(item.geom_rate) ?? null,
    squawk: stringValue(item.squawk),
    emergency:
      stringValue(item.emergency) === "NONE"
        ? null
        : stringValue(item.emergency),
    ...classification,
    seenSeconds,
    updatedAt: new Date(generatedAt - seenSeconds * 1_000).toISOString(),
    track: [],
    source: "adsb.lol",
  };
}

function attachObservedTrack(aircraft: LiveAircraft): LiveAircraft {
  const observedAt = new Date(aircraft.updatedAt).getTime();
  const existing = trackHistories.get(aircraft.hex);
  const lastPoint = existing?.points.at(-1);
  const shouldReset =
    !existing ||
    !lastPoint ||
    observedAt - new Date(lastPoint.observedAt).getTime() > TRACK_RESET_GAP_MS;
  const points = shouldReset ? [] : [...existing.points];
  const previousPoint = shouldReset ? undefined : lastPoint;
  const positionChanged =
    !previousPoint ||
    previousPoint.latitude !== aircraft.latitude ||
    previousPoint.longitude !== aircraft.longitude;
  const timestampAdvanced =
    !previousPoint || observedAt > new Date(previousPoint.observedAt).getTime();

  if (positionChanged && timestampAdvanced) {
    points.push({
      latitude: aircraft.latitude,
      longitude: aircraft.longitude,
      observedAt: aircraft.updatedAt,
    });
  }

  const recentPoints = points
    .filter(
      (point) =>
        observedAt - new Date(point.observedAt).getTime() <= TRACK_RETENTION_MS,
    )
    .slice(-MAX_TRACK_POINTS);
  trackHistories.set(aircraft.hex, {
    lastSeenAt: observedAt,
    points: recentPoints,
  });

  return { ...aircraft, track: recentPoints };
}

function pruneObservedTracks(now: number): void {
  for (const [hex, history] of trackHistories) {
    if (now - history.lastSeenAt > TRACK_RETENTION_MS) {
      trackHistories.delete(hex);
    }
  }
}

async function fetchCoveragePoint(
  point: (typeof FRANCE_COVERAGE_POINTS)[number],
): Promise<{ generatedAt: number; aircraft: AdsbAircraft[] }> {
  const url = `${apiBaseUrl()}/v2/point/${point.latitude}/${point.longitude}/${point.radiusNm}`;
  let response: Response | null = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    response = await fetch(url, {
      cache: "no-store",
      headers: {
        Accept: "application/json",
        "User-Agent":
          "Fire-Map-Monitoring/1.0 (+https://github.com/anisayari/Fire-Map-Monitoring)",
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status !== 429 || attempt === 1) break;
    const retryAfter = Number(response.headers.get("retry-after") ?? 2);
    await delay(Math.min(10, Math.max(1, retryAfter)) * 1_000);
  }
  if (!response) throw new Error("adsb.lol n’a renvoyé aucune réponse");
  if (!response.ok) {
    throw new Error(`adsb.lol HTTP ${response.status}`);
  }
  const payload = (await response.json()) as AdsbResponse;
  return {
    generatedAt: responseTimestamp(payload.now),
    aircraft: payload.ac ?? payload.aircraft ?? [],
  };
}

function unavailablePayload(
  country: MonitoredCountry,
  state: "missing" | "error",
  detail: string,
): AircraftPayload {
  const generatedAt = new Date().toISOString();
  return {
    generatedAt,
    countryCode: country.code,
    state,
    detail,
    aircraft: [],
    counts: { firefighting: 0, helicopter: 0, civil: 0 },
    source: {
      id: "adsb-aircraft",
      label: "Trafic ADS-B",
      provider: "adsb.lol",
      state,
      detail,
      lastAcquisition: null,
      url: SOURCE_URL,
    },
  };
}

async function loadFranceAircraft(
  country: MonitoredCountry,
): Promise<AircraftPayload> {
  const responses: Awaited<ReturnType<typeof fetchCoveragePoint>>[] = [];
  for (const [index, point] of FRANCE_COVERAGE_POINTS.entries()) {
    if (index > 0) await delay(1_100);
    responses.push(await fetchCoveragePoint(point));
  }

  const generatedAt = Math.max(...responses.map((item) => item.generatedAt));
  const byHex = new Map<string, LiveAircraft>();
  for (const response of responses) {
    for (const rawAircraft of response.aircraft) {
      const aircraft = normalizeAircraft(rawAircraft, response.generatedAt);
      if (!aircraft) continue;
      const previous = byHex.get(aircraft.hex);
      if (!previous || aircraft.seenSeconds < previous.seenSeconds) {
        byHex.set(aircraft.hex, aircraft);
      }
    }
  }

  const filtered = (await filterToCountry([...byHex.values()], country)).map(
    attachObservedTrack,
  );
  pruneObservedTracks(generatedAt);
  filtered.sort((left, right) => {
    const priority = { firefighting: 0, helicopter: 1, civil: 2 } as const;
    return (
      priority[left.category] - priority[right.category] ||
      (right.altitudeFeet ?? 0) - (left.altitudeFeet ?? 0)
    );
  });

  const counts = {
    firefighting: filtered.filter((aircraft) => aircraft.isFirefighting).length,
    helicopter: filtered.filter((aircraft) => aircraft.isHelicopter).length,
    civil: filtered.filter((aircraft) => aircraft.isCivil).length,
  };
  const detail = `${filtered.length.toLocaleString("fr-FR")} aéronefs ADS-B en vol · ${counts.firefighting} moyens de secours · ${counts.helicopter} hélicoptères`;

  return {
    generatedAt: new Date(generatedAt).toISOString(),
    countryCode: country.code,
    state: "ready",
    detail,
    aircraft: filtered,
    counts,
    source: {
      id: "adsb-aircraft",
      label: "Trafic ADS-B",
      provider: "adsb.lol",
      state: "ready",
      detail,
      lastAcquisition: new Date(generatedAt).toISOString(),
      url: SOURCE_URL,
    },
  };
}

export async function getLiveAircraft(
  country: MonitoredCountry,
): Promise<AircraftPayload> {
  if (!country.coverage.aircraft) {
    return unavailablePayload(
      country,
      "missing",
      "Le suivi ADS-B national est actuellement configuré pour la France.",
    );
  }
  if (!isFeedEnabled()) {
    return unavailablePayload(
      country,
      "missing",
      "Le flux ADS-B a été désactivé par AIRCRAFT_FEED_ENABLED.",
    );
  }

  const cached = cache.get(country.code);
  if (cached && cached.expiresAt > Date.now()) return cached.payload;
  const currentRequest = pending.get(country.code);
  if (currentRequest) return currentRequest;

  const request = loadFranceAircraft(country)
    .then((payload) => {
      cache.set(country.code, {
        expiresAt: Date.now() + cacheDurationMs(),
        payload,
      });
      return payload;
    })
    .catch((error: unknown) =>
      unavailablePayload(
        country,
        "error",
        error instanceof Error
          ? `Flux ADS-B indisponible · ${error.message}`
          : "Flux ADS-B temporairement indisponible.",
      ),
    )
    .finally(() => pending.delete(country.code));
  pending.set(country.code, request);
  return request;
}
