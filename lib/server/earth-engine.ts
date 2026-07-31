/* eslint-disable @typescript-eslint/no-explicit-any -- The official Earth Engine JavaScript client does not publish TypeScript definitions. */
import "server-only";
import fs from "node:fs";
import path from "node:path";
import type { DashboardRange, LayerFrame, MapLayer } from "@/lib/types";
import type { MonitoredCountry } from "@/lib/countries";
import { resolveDashboardWindow } from "@/lib/dashboard-window";

interface EarthEngineResult {
  layers: MapLayer[];
  ready: boolean;
  error: string | null;
  latestSentinelAcquisition: string | null;
  latestViirsAcquisition: string | null;
}

interface ServiceAccountKey {
  client_email?: string;
  private_key?: string;
  project_id?: string;
  [key: string]: unknown;
}

let initializationPromise: Promise<{
  ee: Record<string, any>;
  project: string;
}> | null = null;
const layerCache = new Map<
  string,
  { expiresAt: number; result: EarthEngineResult }
>();

function readServiceAccount(): ServiceAccountKey | null {
  const inlineJson = process.env.EARTH_ENGINE_SERVICE_ACCOUNT_JSON?.trim();
  if (inlineJson) {
    return JSON.parse(inlineJson) as ServiceAccountKey;
  }

  const configuredPath =
    process.env.EARTH_ENGINE_SERVICE_ACCOUNT_FILE?.trim() ||
    process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
  if (!configuredPath) {
    return null;
  }

  const resolved = path.resolve(configuredPath);
  return JSON.parse(fs.readFileSync(resolved, "utf8")) as ServiceAccountKey;
}

function authenticate(
  ee: Record<string, any>,
  privateKey: ServiceAccountKey,
  project: string,
): Promise<void> {
  return new Promise((resolve, reject) => {
    ee.data.authenticateViaPrivateKey(
      privateKey,
      () => {
        ee.initialize(
          null,
          null,
          () => resolve(),
          (error: unknown) =>
            reject(
              error instanceof Error
                ? error
                : new Error(`Initialisation Earth Engine: ${String(error)}`),
            ),
          null,
          project,
        );
      },
      (error: unknown) =>
        reject(
          error instanceof Error
            ? error
            : new Error(`Authentification Earth Engine: ${String(error)}`),
        ),
    );
  });
}

async function getEarthEngine() {
  if (initializationPromise) {
    return initializationPromise;
  }

  initializationPromise = (async () => {
    const privateKey = readServiceAccount();
    if (!privateKey?.client_email || !privateKey.private_key) {
      throw new Error(
        "Compte de service Earth Engine absent. Configurez EARTH_ENGINE_SERVICE_ACCOUNT_FILE.",
      );
    }

    const project =
      process.env.EARTHENGINE_PROJECT?.trim() || privateKey.project_id?.trim();
    if (!project) {
      throw new Error("EARTHENGINE_PROJECT est requis.");
    }

    const imported = await import("@google/earthengine");
    const ee = (imported.default ?? imported) as Record<string, any>;
    await authenticate(ee, privateKey, project);
    return { ee, project };
  })();

  try {
    return await initializationPromise;
  } catch (error) {
    initializationPromise = null;
    throw error;
  }
}

function getInfo<T>(value: Record<string, any>): Promise<T> {
  return new Promise((resolve, reject) => {
    value.evaluate((result: T, error: unknown) => {
      if (error) {
        reject(
          error instanceof Error ? error : new Error(String(error)),
        );
      } else {
        resolve(result);
      }
    });
  });
}

function getMapId(
  image: Record<string, any>,
  visualization: Record<string, unknown>,
): Promise<{ urlFormat: string }> {
  return new Promise((resolve, reject) => {
    image.getMapId(
      visualization,
      (result: Record<string, any> | null, error: unknown) => {
        if (error || !result?.urlFormat) {
          reject(
            error instanceof Error
              ? error
              : new Error(
                  error
                    ? String(error)
                    : "Earth Engine n'a pas retourné d'URL de tuiles.",
                ),
          );
          return;
        }
        resolve({ urlFormat: result.urlFormat as string });
      },
    );
  });
}

function sampleDailyAcquisitions(
  timestamps: number[],
  maxFrames: number,
): Array<{ day: string; acquiredAt: string }> {
  const latestByDay = new Map<string, number>();
  for (const timestamp of timestamps) {
    if (!Number.isFinite(timestamp)) continue;
    const day = new Date(timestamp).toISOString().slice(0, 10);
    latestByDay.set(day, Math.max(latestByDay.get(day) ?? 0, timestamp));
  }

  const acquisitions = [...latestByDay.entries()]
    .sort((left, right) => left[1] - right[1])
    .map(([day, timestamp]) => ({
      day,
      acquiredAt: new Date(timestamp).toISOString(),
    }));
  if (acquisitions.length <= maxFrames) return acquisitions;

  const selectedIndexes = new Set<number>();
  for (let index = 0; index < maxFrames; index += 1) {
    selectedIndexes.add(
      Math.round((index * (acquisitions.length - 1)) / (maxFrames - 1)),
    );
  }
  return acquisitions.filter((_, index) => selectedIndexes.has(index));
}

export function hasEarthEngineConfiguration(): boolean {
  return Boolean(
    process.env.EARTH_ENGINE_SERVICE_ACCOUNT_JSON?.trim() ||
      process.env.EARTH_ENGINE_SERVICE_ACCOUNT_FILE?.trim() ||
      process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim(),
  );
}

async function buildEarthEngineLayers(
  range: DashboardRange,
  country: MonitoredCountry,
): Promise<EarthEngineResult> {
  if (!hasEarthEngineConfiguration()) {
    return {
      layers: [],
      ready: false,
      error: null,
      latestSentinelAcquisition: null,
      latestViirsAcquisition: null,
    };
  }

  let stage = "initialisation Earth Engine";
  try {
    const { ee } = await getEarthEngine();
    const [west, south, east, north] = country.bbox;
    const window = resolveDashboardWindow(range);
    const roi = ee.Geometry.Rectangle([west, south, east, north]);
    const end = ee.Date(window.end.toISOString());
    const historyStart = ee.Date(window.start.toISOString());
    const start = historyStart.advance(-10, "day");
    const sentinel = ee
      .ImageCollection("COPERNICUS/S2_SR_HARMONIZED")
      .filterBounds(roi)
      .filterDate(start, end);
    const sentinelHistory = sentinel.filterDate(historyStart, end);
    const viirs = ee
      .ImageCollection("NASA/LANCE/NOAA20_VIIRS/C2")
      .filterBounds(roi)
      .filterDate(historyStart, end);
    stage = "inventaire des acquisitions";
    const [
      sentinelCount,
      viirsCount,
      sentinelHistoryTimestamps,
      viirsTimestamps,
      latestSentinelAcquisition,
    ] = await Promise.all([
      getInfo<number>(sentinel.size()),
      getInfo<number>(viirs.size()),
      getInfo<number[]>(
        sentinelHistory.aggregate_array("system:time_start"),
      ).catch(() => []),
      getInfo<number[]>(viirs.aggregate_array("system:time_start")).catch(
        () => [],
      ),
      getInfo<string | null>(
        ee
          .Date(
            sentinel
              .sort("system:time_start", false)
              .first()
              .get("system:time_start"),
          )
          .format("YYYY-MM-dd'T'HH:mm:ss'Z'"),
      ).catch(() => null),
    ]);

    const layers: MapLayer[] = [];
    let latestSentinel: string | null = null;
    let latestViirs: string | null = null;

    if (sentinelCount > 0) {
      const dailyAcquisitions = sampleDailyAcquisitions(
        sentinelHistoryTimestamps,
        range === 30 ? 31 : range === 7 ? 8 : 2,
      );
      if (dailyAcquisitions.length === 0 && latestSentinelAcquisition) {
        dailyAcquisitions.push({
          day: latestSentinelAcquisition.slice(0, 10),
          acquiredAt: latestSentinelAcquisition,
        });
      }

      const naturalFrames: LayerFrame[] = [];
      const batchSize = 4;
      for (let index = 0; index < dailyAcquisitions.length; index += batchSize) {
        const batch = dailyAcquisitions.slice(index, index + batchSize);
        stage = `imagerie Sentinel-2 visible ${batch[0]?.day ?? ""}`;
        const batchFrames = await Promise.all(
          batch.map(async ({ day, acquiredAt }) => {
            const dayStart = ee.Date(day);
            const dailyImage = sentinel
              .filterDate(dayStart, dayStart.advance(1, "day"))
              .select(["B4", "B3", "B2"])
              .sort("system:time_start")
              .mosaic()
              .clip(roi);
            const naturalFrameMap = await getMapId(dailyImage, {
              bands: ["B4", "B3", "B2"],
              min: 150,
              max: 3200,
              gamma: 1.12,
            });
            return {
              id: `sentinel-2-natural-${day}`,
              acquiredAt,
              label: "Sentinel-2",
              tileUrl: naturalFrameMap.urlFormat,
            } satisfies LayerFrame;
          }),
        );
        naturalFrames.push(...batchFrames);
      }

      const latestFrame = naturalFrames.at(-1);
      const latestDay = dailyAcquisitions.at(-1);
      if (!latestFrame || !latestDay) {
        throw new Error("Earth Engine n'a retourné aucune acquisition Sentinel-2.");
      }
      const latestDayStart = ee.Date(latestDay.day);
      const latestDayImage = sentinel
        .filterDate(latestDayStart, latestDayStart.advance(1, "day"))
        .select(["B12", "B11", "B8"])
        .sort("system:time_start")
        .mosaic()
        .clip(roi);
      stage = `imagerie Sentinel-2 SWIR ${latestDay.day}`;
      const swirMap = await getMapId(latestDayImage, {
        bands: ["B12", "B11", "B8"],
        min: 200,
        max: 4200,
        gamma: 1.08,
      });
      latestSentinel = latestSentinelAcquisition ?? latestDay.acquiredAt;
      layers.push({
        id: "sentinel-2-natural",
        label: "Sentinel-2 couleur naturelle",
        kind: "sentinel-natural",
        tileUrl: latestFrame.tileUrl ?? null,
        defaultVisible: true,
        defaultOpacity: 0.92,
        disabled: false,
        detail:
          naturalFrames.length > 1
            ? `${naturalFrames.length} acquisitions brutes · nuages et fumée conservés`
            : "Acquisition brute · nuages et fumée conservés · pixels 10 m",
        acquiredAt: latestSentinel,
        frames: naturalFrames,
      });
      layers.push({
        id: "sentinel-2-swir",
        label: "Sentinel-2 SWIR",
        kind: "sentinel-swir",
        tileUrl: swirMap.urlFormat,
        defaultVisible: false,
        defaultOpacity: 0.7,
        disabled: false,
        detail: "Acquisition SWIR brute de la date Sentinel courante",
        acquiredAt: latestSentinel,
        frames: [
          {
            id: `sentinel-2-swir-${latestDay.day}`,
            acquiredAt: latestDay.acquiredAt,
            label: "Sentinel-2 SWIR",
            tileUrl: swirMap.urlFormat,
          },
        ],
      });
    }

    if (viirsCount > 0) {
      try {
        stage = "imagerie thermique NASA VIIRS";
        const viirsImage = viirs.select("Bright_ti4").max().clip(roi).selfMask();
        const dailyAcquisitions = sampleDailyAcquisitions(viirsTimestamps, 15);
        const [viirsMap, acquisition, frames] = await Promise.all([
          getMapId(viirsImage, {
            min: 300,
            max: 400,
            palette: ["ffd166", "ff7a1a", "ff3d21", "ffffff"],
          }),
          getInfo<string | null>(
            ee
              .Date(
                viirs
                  .sort("system:time_start", false)
                  .first()
                  .get("system:time_start"),
              )
              .format("YYYY-MM-dd'T'HH:mm:ss'Z'"),
          ).catch(() => null),
          Promise.all(
            dailyAcquisitions.map(async ({ day, acquiredAt }) => {
              const dayStart = ee.Date(day);
              const dailyImage = viirs
                .filterDate(dayStart, dayStart.advance(1, "day"))
                .select("Bright_ti4")
                .max()
                .clip(roi)
                .selfMask();
              const map = await getMapId(dailyImage, {
                min: 300,
                max: 400,
                palette: ["ffd166", "ff7a1a", "ff3d21", "ffffff"],
              });
              return {
                id: `nasa-viirs-${day}`,
                acquiredAt,
                label: "NASA VIIRS",
                tileUrl: map.urlFormat,
              } satisfies LayerFrame;
            }),
          ),
        ]);
        latestViirs = acquisition;
        layers.push({
          id: "nasa-viirs",
          label: "NASA VIIRS",
          kind: "viirs",
          tileUrl: viirsMap.urlFormat,
          defaultVisible: true,
          defaultOpacity: 1,
          disabled: false,
          detail:
            frames.length > 1
              ? `${frames.length} acquisitions thermiques réelles`
              : "Anomalies thermiques NOAA-20 à 375 m",
          acquiredAt: latestViirs,
          frames,
        });
      } catch {
        // NASA FIRMS remains the authoritative thermal source if the optional
        // Earth Engine VIIRS raster exceeds its national processing quota.
      }
    }

    return {
      ready: true,
      error: null,
      latestSentinelAcquisition: latestSentinel,
      latestViirsAcquisition: latestViirs,
      layers,
    };
  } catch (error) {
    return {
      layers: [],
      ready: false,
      error:
        error instanceof Error
          ? `${stage}: ${error.message}`
          : `${stage}: erreur Earth Engine inconnue`,
      latestSentinelAcquisition: null,
      latestViirsAcquisition: null,
    };
  }
}

export async function getEarthEngineLayers(
  range: DashboardRange,
  country: MonitoredCountry,
): Promise<EarthEngineResult> {
  const cacheKey = `${country.code}:${range}`;
  const cached = layerCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.result;
  }

  const result = await buildEarthEngineLayers(range, country);
  if (result.ready) {
    layerCache.set(cacheKey, {
      expiresAt: Date.now() + 5 * 60 * 1000,
      result,
    });
  }
  return result;
}
