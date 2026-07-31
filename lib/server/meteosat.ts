import "server-only";
import type { DashboardRange, LayerFrame, MapLayer } from "@/lib/types";
import { resolveDashboardWindow } from "@/lib/dashboard-window";

const WMS_ENDPOINT =
  "https://adaguc.lsasvcs.ipma.pt/adagucserver?dataset=MSG-FRP";
const CAPABILITIES_URL =
  `${WMS_ENDPOINT}&service=WMS&request=GetCapabilities&version=1.3.0`;

interface MeteosatResult {
  ready: boolean;
  error: string | null;
  layer: MapLayer | null;
  latestAcquisition: string | null;
}

function extractLatestAcquisition(capabilities: string): string | null {
  const dimension = capabilities.match(
    /<(?:Dimension|Extent)[^>]*name=["']time["'][^>]*>([^<]+)<\/(?:Dimension|Extent)>/i,
  )?.[1];
  if (!dimension) return null;

  const values = dimension.trim().split("/");
  const candidate = values.length >= 2 ? values[1] : values[0];
  const timestamp = new Date(candidate);
  return Number.isNaN(timestamp.getTime()) ? null : timestamp.toISOString();
}

function buildMeteosatFrames(
  capabilities: string,
  range: DashboardRange,
): LayerFrame[] {
  const dimension = capabilities.match(
    /<(?:Dimension|Extent)[^>]*name=["']time["'][^>]*>([^<]+)<\/(?:Dimension|Extent)>/i,
  )?.[1];
  const capabilityRange = dimension?.trim().split("/");
  if (!capabilityRange || capabilityRange.length < 3) return [];

  const sourceStart = new Date(capabilityRange[0]).getTime();
  const sourceEnd = new Date(capabilityRange[1]).getTime();
  const duration = capabilityRange[2].match(
    /^PT(?:(\d+)H)?(?:(\d+)M)?$/i,
  );
  const nativeStepMs = duration
    ? ((Number(duration[1] ?? 0) * 60 + Number(duration[2] ?? 0)) * 60_000)
    : 0;
  if (
    !Number.isFinite(sourceStart) ||
    !Number.isFinite(sourceEnd) ||
    nativeStepMs <= 0
  ) {
    return [];
  }

  const window = resolveDashboardWindow(range);
  const windowStart = Math.max(sourceStart, window.start.getTime());
  const windowEnd = Math.min(sourceEnd, window.end.getTime());
  if (windowEnd < windowStart) return [];
  const firstNativeIndex = Math.ceil(
    (windowStart - sourceStart) / nativeStepMs,
  );
  const firstTime = sourceStart + firstNativeIndex * nativeStepMs;
  const lastNativeIndex = Math.floor(
    (windowEnd - sourceStart) / nativeStepMs,
  );
  const lastTime = sourceStart + lastNativeIndex * nativeStepMs;
  if (firstTime > lastTime) return [];
  const availableCount =
    Math.floor((lastTime - firstTime) / nativeStepMs) + 1;
  const maxFrames = range === 1 ? 49 : range === 7 ? 43 : 31;
  const stride = Math.max(1, Math.ceil(availableCount / maxFrames));
  const frames: LayerFrame[] = [];

  for (
    let timestamp = firstTime;
    timestamp <= lastTime;
    timestamp += nativeStepMs * stride
  ) {
    const acquiredAt = new Date(timestamp).toISOString();
    frames.push({
      id: `meteosat-frp-${acquiredAt}`,
      acquiredAt,
      label: "Meteosat FRP",
      wmsTime: acquiredAt,
    });
  }

  const latest = new Date(lastTime).toISOString();
  if (frames.at(-1)?.acquiredAt !== latest) {
    frames.push({
      id: `meteosat-frp-${latest}`,
      acquiredAt: latest,
      label: "Meteosat FRP",
      wmsTime: latest,
    });
  }

  return frames;
}

export async function getMeteosatLayer(
  range: DashboardRange,
): Promise<MeteosatResult> {
  try {
    const response = await fetch(CAPABILITIES_URL, {
      next: { revalidate: 300 },
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) {
      throw new Error(`Meteosat WMS HTTP ${response.status}`);
    }

    const capabilities = await response.text();
    if (!/<Name>FRP<\/Name>/i.test(capabilities)) {
      throw new Error("La couche FRP n'est pas annoncée par le service Meteosat.");
    }

    const frames = buildMeteosatFrames(capabilities, range);
    const latestAcquisition =
      frames.at(-1)?.acquiredAt ?? extractLatestAcquisition(capabilities);
    return {
      ready: true,
      error: null,
      latestAcquisition,
      layer: {
        id: "meteosat-frp",
        label: "Meteosat FRP",
        kind: "meteosat-frp",
        tileUrl: null,
        defaultVisible: true,
        defaultOpacity: 0.9,
        disabled: false,
        detail: "Feux actifs MSG/SEVIRI · mise à jour 15 min",
        acquiredAt: latestAcquisition,
        frames,
        wms: {
          url: WMS_ENDPOINT,
          layers: "FRP",
          format: "image/png",
          transparent: true,
          version: "1.3.0",
          styles: "",
          time: latestAcquisition,
        },
      },
    };
  } catch (error) {
    return {
      ready: false,
      error:
        error instanceof Error ? error.message : "Erreur Meteosat inconnue",
      layer: null,
      latestAcquisition: null,
    };
  }
}
