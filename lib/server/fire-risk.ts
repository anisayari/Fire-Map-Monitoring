import "server-only";
import type { MapLayer } from "@/lib/types";

const WMS_ENDPOINT =
  "https://adaguc.lsasvcs.ipma.pt/adagucserver?dataset=MSG-FRMv3";
const CAPABILITIES_URL =
  `${WMS_ENDPOINT}&service=WMS&request=GetCapabilities&version=1.3.0`;

interface FireRiskResult {
  ready: boolean;
  error: string | null;
  layer: MapLayer | null;
  validAt: string | null;
}

function selectForecastTime(capabilities: string): string | null {
  const dimension = capabilities.match(
    /<(?:Dimension|Extent)[^>]*name=["']time["'][^>]*>([^<]+)<\/(?:Dimension|Extent)>/i,
  )?.[1];
  if (!dimension) return null;

  const [startValue, endValue] = dimension.trim().split("/");
  const start = new Date(startValue);
  const end = new Date(endValue || startValue);
  const today = new Date();
  today.setUTCHours(12, 0, 0, 0);
  if (today < start) return start.toISOString();
  if (today > end) return end.toISOString();
  return today.toISOString();
}

export async function getMeteosatFireRiskLayer(): Promise<FireRiskResult> {
  try {
    const response = await fetch(CAPABILITIES_URL, {
      next: { revalidate: 1800 },
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) {
      throw new Error(`Meteosat Fire Risk WMS HTTP ${response.status}`);
    }

    const capabilities = await response.text();
    if (!/<Name>Risk<\/Name>/i.test(capabilities)) {
      throw new Error("La couche de risque feu n'est pas annoncée.");
    }

    const validAt = selectForecastTime(capabilities);
    return {
      ready: true,
      error: null,
      validAt,
      layer: {
        id: "meteosat-risk",
        label: "Risque feu Meteosat",
        kind: "fire-risk",
        tileUrl: null,
        defaultVisible: false,
        defaultOpacity: 0.68,
        disabled: false,
        detail: "Prévision de danger feu · aujourd’hui à J+9",
        acquiredAt: validAt,
        wms: {
          url: WMS_ENDPOINT,
          layers: "Risk",
          format: "image/png",
          transparent: true,
          version: "1.3.0",
          styles: "",
          time: validAt,
        },
      },
    };
  } catch (error) {
    return {
      ready: false,
      error:
        error instanceof Error
          ? error.message
          : "Erreur Meteosat Fire Risk inconnue",
      layer: null,
      validAt: null,
    };
  }
}
