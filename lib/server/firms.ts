import "server-only";
import type {
  CountryArea,
  DashboardRange,
  FireAlert,
  FirmsSensorId,
  FirmsSensorLabel,
} from "@/lib/types";
import type { MonitoredCountry } from "@/lib/countries";
import {
  countCalendarDays,
  resolveDashboardWindow,
} from "@/lib/dashboard-window";
import { filterToCountry } from "@/lib/server/country-geometry";

interface FirmsResult {
  alerts: FireAlert[];
  error: string | null;
  warning: string | null;
  configured: boolean;
  sensorCounts: Record<FirmsSensorId, number>;
  availableSensorIds: FirmsSensorId[];
}

interface FirmsSensor {
  id: FirmsSensorId;
  label: FirmsSensorLabel;
  resolutionMeters: number;
}

const FIRMS_CACHE_TTL_MS = 10 * 60 * 1_000;
const FIRMS_ERROR_CACHE_TTL_MS = 60 * 1_000;
const firmsCache = new Map<
  string,
  { expiresAt: number; result: FirmsResult }
>();
const firmsRequests = new Map<string, Promise<FirmsResult>>();

const FIRMS_SENSORS: FirmsSensor[] = [
  {
    id: "VIIRS_NOAA20_NRT",
    label: "VIIRS NOAA-20",
    resolutionMeters: 375,
  },
  {
    id: "VIIRS_NOAA21_NRT",
    label: "VIIRS NOAA-21",
    resolutionMeters: 375,
  },
  {
    id: "VIIRS_SNPP_NRT",
    label: "VIIRS S-NPP",
    resolutionMeters: 375,
  },
  { id: "MODIS_NRT", label: "MODIS", resolutionMeters: 1_000 },
];

const emptySensorCounts = (): Record<FirmsSensorId, number> => ({
  VIIRS_NOAA20_NRT: 0,
  VIIRS_NOAA21_NRT: 0,
  VIIRS_SNPP_NRT: 0,
  MODIS_NRT: 0,
});

const confidenceMap: Record<string, FireAlert["confidence"]> = {
  h: "élevée",
  high: "élevée",
  n: "nominale",
  nominal: "nominale",
  l: "faible",
  low: "faible",
};

function parseCsvLine(line: string): string[] {
  const values: string[] = [];
  let current = "";
  let quoted = false;

  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === '"') {
      if (quoted && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === "," && !quoted) {
      values.push(current);
      current = "";
    } else {
      current += character;
    }
  }
  values.push(current);
  return values;
}

function toIsoDate(date: string, hhmm: string): string {
  const normalized = hhmm.padStart(4, "0");
  const hours = normalized.slice(0, 2);
  const minutes = normalized.slice(2, 4);
  return `${date}T${hours}:${minutes}:00.000Z`;
}

function describeCountryArea(
  latitude: number,
  longitude: number,
  country: MonitoredCountry,
): CountryArea {
  const [west, south, east, north] = country.bbox;
  const horizontal = (longitude - west) / (east - west);
  const vertical = (latitude - south) / (north - south);
  if (vertical >= 0.72) return "north";
  if (vertical <= 0.32 && horizontal < 0.5) return "south-west";
  if (vertical <= 0.32) return "south-east";
  if (horizontal <= 0.28) return "west";
  if (horizontal >= 0.72) return "east";
  return "center";
}

function describeAreaInFrench(
  area: CountryArea,
  country: MonitoredCountry,
): string {
  const labels: Record<CountryArea, string> = {
    north: "Nord",
    "south-west": "Sud-Ouest",
    "south-east": "Sud-Est",
    west: "Ouest",
    east: "Est",
    center: "Centre",
  };
  return `${labels[area]} · ${country.names.fr}`;
}

function parseConfidence(value: string): FireAlert["confidence"] {
  const normalized = value?.toLowerCase();
  if (confidenceMap[normalized]) return confidenceMap[normalized];
  const numeric = Number(value);
  if (Number.isFinite(numeric)) {
    if (numeric >= 80) return "élevée";
    if (numeric >= 30) return "nominale";
    return "faible";
  }
  return "nominale";
}

async function fetchFirmsAlertsUncached(
  range: DashboardRange,
  country: MonitoredCountry,
): Promise<FirmsResult> {
  const mapKey = process.env.NASA_FIRMS_MAP_KEY?.trim();
  if (!mapKey) {
    return {
      alerts: [],
      error: null,
      warning: null,
      configured: false,
      sensorCounts: emptySensorCounts(),
      availableSensorIds: [],
    };
  }

  const window = resolveDashboardWindow(range);
  const [west, south, east, north] = country.bbox;
  const totalCalendarDays = countCalendarDays(window);
  const firstDay = new Date(
    Date.UTC(
      window.start.getUTCFullYear(),
      window.start.getUTCMonth(),
      window.start.getUTCDate(),
    ),
  );
  const batches: Array<{ start: Date; days: number }> = [];
  for (let offset = 0; offset < totalCalendarDays; offset += 5) {
    batches.push({
      start: new Date(firstDay.getTime() + offset * 24 * 60 * 60 * 1000),
      days: Math.min(5, totalCalendarDays - offset),
    });
  }

  try {
    const sensorResults = await Promise.allSettled(
      FIRMS_SENSORS.map(async (sensor) => {
        const csvBatches: string[] = [];
        for (const [batchIndex, batch] of batches.entries()) {
          const url = [
            "https://firms.modaps.eosdis.nasa.gov/api/area/csv",
            encodeURIComponent(mapKey),
            sensor.id,
            `${west},${south},${east},${north}`,
            batch.days,
            batch.start.toISOString().slice(0, 10),
          ].join("/");
          const response = await fetch(url, {
            cache: "no-store",
            signal: AbortSignal.timeout(20_000),
          });
          if (!response.ok) {
            throw new Error(`${sensor.label} · HTTP ${response.status}`);
          }
          csvBatches.push(await response.text());
          if (batchIndex < batches.length - 1) {
            await new Promise((resolve) => setTimeout(resolve, 120));
          }
        }
        return { sensor, csvBatches };
      }),
    );
    const successfulSensors = sensorResults.flatMap((result) =>
      result.status === "fulfilled" ? [result.value] : [],
    );
    const failedSensors = sensorResults.flatMap((result, index) =>
      result.status === "rejected" ? [FIRMS_SENSORS[index].label] : [],
    );
    if (!successfulSensors.length) {
      throw new Error(
        `Aucun catalogue FIRMS disponible (${failedSensors.join(", ")})`,
      );
    }

    const parsedAlerts = successfulSensors
      .flatMap(({ sensor, csvBatches }) => {
        return csvBatches.flatMap((raw) => {
          const lines = raw.trim().split(/\r?\n/).filter(Boolean);
          if (!lines.length) return [];
          const headers = parseCsvLine(lines[0]);
          if (!headers.includes("latitude") || !headers.includes("longitude")) {
            throw new Error(
              `${sensor.label} n'a pas retourné le format CSV attendu.`,
            );
          }
          return lines.slice(1).map((line) => ({ headers, line, sensor }));
        });
      })
      .map(({ headers, line, sensor }): FireAlert | null => {
        const values = parseCsvLine(line);
        const row = Object.fromEntries(
          headers.map((header, headerIndex) => [
            header,
            values[headerIndex] ?? "",
          ]),
        );
        const latitude = Number(row.latitude);
        const longitude = Number(row.longitude);
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
          return null;
        }

        const area = describeCountryArea(latitude, longitude, country);
        const location = describeAreaInFrench(area, country);
        const confidence = parseConfidence(row.confidence);

        return {
          id: `firms-${sensor.id}-${row.acq_date}-${row.acq_time}-${latitude.toFixed(5)}-${longitude.toFixed(5)}`,
          title: `Anomalie thermique — ${location}`,
          location,
          area,
          countryCode: country.code,
          latitude,
          longitude,
          acquiredAt: toIsoDate(row.acq_date, row.acq_time),
          source: "NASA FIRMS",
          sensorId: sensor.id,
          sensor: sensor.label,
          resolutionMeters: sensor.resolutionMeters,
          confidence,
          fireRadiativePower: Number.isFinite(Number(row.frp))
            ? Number(row.frp)
            : null,
          brightness: Number.isFinite(
            Number(row.bright_ti4 || row.brightness),
          )
            ? Number(row.bright_ti4 || row.brightness)
            : null,
          dayNight:
            row.daynight === "D" ? "jour" : row.daynight === "N" ? "nuit" : null,
        };
      })
      .filter((alert): alert is FireAlert => alert !== null)
      .filter((alert) => {
        const acquiredAt = new Date(alert.acquiredAt).getTime();
        return (
          acquiredAt >= window.start.getTime() &&
          acquiredAt <= window.end.getTime()
        );
      });
    const uniqueAlerts = [
      ...new Map(parsedAlerts.map((alert) => [alert.id, alert])).values(),
    ];
    const alerts = (await filterToCountry(uniqueAlerts, country))
      .sort(
        (left, right) =>
          new Date(right.acquiredAt).getTime() -
          new Date(left.acquiredAt).getTime(),
      );
    const sensorCounts = emptySensorCounts();
    for (const alert of alerts) {
      if (alert.sensorId) sensorCounts[alert.sensorId] += 1;
    }

    return {
      alerts,
      error: null,
      warning: failedSensors.length
        ? `Catalogues indisponibles : ${failedSensors.join(", ")}`
        : null,
      configured: true,
      sensorCounts,
      availableSensorIds: successfulSensors.map(({ sensor }) => sensor.id),
    };
  } catch (error) {
    return {
      alerts: [],
      error: error instanceof Error ? error.message : "Erreur FIRMS inconnue",
      warning: null,
      configured: true,
      sensorCounts: emptySensorCounts(),
      availableSensorIds: [],
    };
  }
}

export async function fetchFirmsAlerts(
  range: DashboardRange,
  country: MonitoredCountry,
): Promise<FirmsResult> {
  const cacheKey = `${country.code}:${range}`;
  const cached = firmsCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.result;

  const activeRequest = firmsRequests.get(cacheKey);
  if (activeRequest) return activeRequest;

  const request = fetchFirmsAlertsUncached(range, country)
    .then((result) => {
      firmsCache.set(cacheKey, {
        expiresAt:
          Date.now() +
          (result.error ? FIRMS_ERROR_CACHE_TTL_MS : FIRMS_CACHE_TTL_MS),
        result,
      });
      return result;
    })
    .finally(() => {
      firmsRequests.delete(cacheKey);
    });
  firmsRequests.set(cacheKey, request);
  return request;
}
