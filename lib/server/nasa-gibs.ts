import "server-only";
import type { DashboardRange, MapLayer } from "@/lib/types";
import { resolveDashboardWindow } from "@/lib/dashboard-window";

const WMS_ENDPOINT =
  "https://gibs.earthdata.nasa.gov/wms/epsg3857/best/wms.cgi";
const LAYER_NAME = "VIIRS_NOAA20_Thermal_Anomalies_375m_All";
const CAPABILITIES_URL =
  `${WMS_ENDPOINT}?service=WMS&request=GetCapabilities&version=1.3.0`;

interface NasaGibsResult {
  ready: boolean;
  error: string | null;
  layer: MapLayer | null;
  latestAcquisition: string | null;
}

export async function getNasaGibsLayer(
  range: DashboardRange,
): Promise<NasaGibsResult> {
  try {
    const response = await fetch(CAPABILITIES_URL, {
      cache: "no-store",
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) {
      throw new Error(`NASA GIBS HTTP ${response.status}`);
    }

    const capabilities = await response.text();
    if (!capabilities.includes(`<Name>${LAYER_NAME}</Name>`)) {
      throw new Error("La couche NOAA-20 n'est pas annoncée par NASA GIBS.");
    }

    const window = resolveDashboardWindow(range);
    const targetTime = Math.max(
      window.start.getTime(),
      Math.min(Date.now(), window.end.getTime() - 1),
    );
    const date = new Date(targetTime).toISOString().slice(0, 10);
    const latestAcquisition = `${date}T00:00:00.000Z`;
    return {
      ready: true,
      error: null,
      latestAcquisition,
      layer: {
        id: "nasa-viirs",
        label: "NASA VIIRS",
        kind: "viirs",
        tileUrl: null,
        defaultVisible: true,
        defaultOpacity: 1,
        disabled: false,
        detail: "Anomalies thermiques NOAA-20 · NASA GIBS",
        acquiredAt: latestAcquisition,
        attribution: "NASA EOSDIS GIBS",
        wms: {
          url: WMS_ENDPOINT,
          layers: LAYER_NAME,
          format: "image/png",
          transparent: true,
          version: "1.3.0",
          styles: "size10",
          time: date,
        },
      },
    };
  } catch (error) {
    return {
      ready: false,
      error:
        error instanceof Error ? error.message : "Erreur NASA GIBS inconnue",
      layer: null,
      latestAcquisition: null,
    };
  }
}
