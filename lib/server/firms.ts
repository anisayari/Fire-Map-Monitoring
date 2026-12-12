import "server-only";
import { parseFirmsBatch, type FirmsSensor } from "@/lib/server/firms-csv";
import type {
  DashboardRange,
  FireAlert,
  FirmsSensorId,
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
        const alerts: FireAlert[] = [];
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
          // Parse inside the sensor job. One malformed catalogue must not
          // invalidate the independently successful instruments.
          const rows = parseFirmsBatch(await response.text(), sensor, country);
          for (const alert of rows) alerts.push(alert);
          if (batchIndex < batches.length - 1) {
            await new Promise((resolve) => setTimeout(resolve, 120));
          }
        }
        return { sensor, alerts };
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
      .flatMap(({ alerts }) => alerts)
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
          (result.error || result.warning ? FIRMS_ERROR_CACHE_TTL_MS : FIRMS_CACHE_TTL_MS),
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
