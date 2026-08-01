import "server-only";
import type {
  DashboardMode,
  DashboardPayload,
  DashboardRange,
  MapLayer,
  SourceStatus,
} from "@/lib/types";
import type { MonitoredCountry } from "@/lib/countries";
import {
  buildBaseLayers,
  buildDefaultSources,
  buildUnavailablePayload,
  buildTimeline,
} from "@/lib/dashboard-defaults";
import { fetchFirmsAlerts } from "@/lib/server/firms";
import {
  getEarthEngineLayers,
  hasEarthEngineConfiguration,
} from "@/lib/server/earth-engine";
import { getMeteosatFireRiskLayer } from "@/lib/server/fire-risk";
import { getMeteosatLayer } from "@/lib/server/meteosat";
import { getNasaGibsLayer } from "@/lib/server/nasa-gibs";
import { getPyroSdisDataset } from "@/lib/server/pyro-sdis";

export function getConfigurationHealth() {
  return {
    earthEngineConfigured: hasEarthEngineConfiguration(),
    firmsConfigured: Boolean(process.env.NASA_FIRMS_MAP_KEY?.trim()),
    nasaGibsPublicWms: true,
    meteosatPublicWms: true,
    meteosatRiskPublicWms: true,
    pyroSdisPublicDataset: true,
    effisPublicWfs: true,
    adsbLolPublicApi: true,
    openMeteoPublicApi: true,
    cnesJufeoPublicApi: false,
    prodalisConnected: false,
  };
}

function mergeLayers(
  baseLayers: MapLayer[],
  earthEngineLayers: MapLayer[],
): MapLayer[] {
  const liveById = new Map(earthEngineLayers.map((layer) => [layer.id, layer]));
  return baseLayers.map((layer) => liveById.get(layer.id) ?? layer);
}

const FIRMS_LAYER_SENSOR = {
  "firms-noaa20": "VIIRS_NOAA20_NRT",
  "firms-noaa21": "VIIRS_NOAA21_NRT",
  "firms-snpp": "VIIRS_SNPP_NRT",
  "firms-modis": "MODIS_NRT",
} as const;

function enrichFirmsLayers(
  layers: MapLayer[],
  counts: Record<string, number>,
  availableSensorIds: Set<string>,
): MapLayer[] {
  return layers.map((layer) => {
    const sensorId =
      FIRMS_LAYER_SENSOR[layer.id as keyof typeof FIRMS_LAYER_SENSOR];
    if (!sensorId) return layer;
    if (!availableSensorIds.has(sensorId)) {
      return {
        ...layer,
        detail: `Catalogue temporairement indisponible · ${layer.detail.split(" · ").at(-1)}`,
      };
    }
    const count = counts[sensorId] ?? 0;
    return {
      ...layer,
      detail: `${count.toLocaleString("fr-FR")} détection${count > 1 ? "s" : ""} · ${layer.detail.split(" · ").at(-1)}`,
    };
  });
}

export async function buildDashboardPayload(
  range: DashboardRange,
  country: MonitoredCountry,
): Promise<DashboardPayload> {
  const fallback = buildUnavailablePayload(range, country);
  const [earthEngine, firms, nasaGibs, meteosat, fireRisk, pyroSdis] =
    await Promise.all([
      getEarthEngineLayers(range, country),
      fetchFirmsAlerts(range, country),
      getNasaGibsLayer(range),
      getMeteosatLayer(range),
      getMeteosatFireRiskLayer(),
      getPyroSdisDataset(),
    ]);

  const hasLiveAlerts = firms.alerts.length > 0;
  const hasLiveLayers =
    (earthEngine.ready && earthEngine.layers.length > 0) ||
    nasaGibs.ready ||
    meteosat.ready ||
    fireRisk.ready;
  if (!hasLiveAlerts && !hasLiveLayers) {
    const sources = buildDefaultSources(country).map((source) => {
      if (source.id === "earth-engine" && earthEngine.error) {
        return {
          ...source,
          state: "error" as const,
          detail: earthEngine.error,
        };
      }
      if (source.id === "nasa-viirs" && (firms.error || nasaGibs.error)) {
        return {
          ...source,
          state: "error" as const,
          detail: firms.error || nasaGibs.error || source.detail,
        };
      }
      if (source.id === "meteosat-frp" && meteosat.error) {
        return {
          ...source,
          state: "error" as const,
          detail: meteosat.error,
        };
      }
      if (source.id === "meteosat-risk" && fireRisk.error) {
        return {
          ...source,
          state: "error" as const,
          detail: fireRisk.error,
        };
      }
      if (source.id === "pyro-sdis") {
        return {
          ...source,
          state: pyroSdis.ready ? ("ready" as const) : ("error" as const),
          detail: pyroSdis.ready
            ? "Extrait annoté chargé depuis Hugging Face"
            : pyroSdis.error || source.detail,
        };
      }
      return source;
    });
    return {
      ...fallback,
      sources,
      referenceDatasets: pyroSdis.datasets,
    };
  }

  const alerts = firms.alerts;
  const mode: DashboardMode =
    hasLiveAlerts && hasLiveLayers ? "live" : "partial";
  const sentinelReady = earthEngine.layers.some(
    (layer) =>
      layer.id === "sentinel-2-natural" || layer.id === "sentinel-2-swir",
  );
  const sources: SourceStatus[] = buildDefaultSources(country).map((source) => {
    if (source.id === "earth-engine") {
      return {
        ...source,
        state: earthEngine.ready ? "ready" : earthEngine.error ? "error" : "missing",
        detail: earthEngine.ready
          ? earthEngine.layers.length > 0
            ? `${earthEngine.layers.length} couche${earthEngine.layers.length > 1 ? "s" : ""} Earth Engine opérationnelle${earthEngine.layers.length > 1 ? "s" : ""}`
            : "API authentifiée · aucune image récente dans la fenêtre"
          : earthEngine.error || source.detail,
        lastAcquisition: earthEngine.latestSentinelAcquisition,
      };
    }
    if (source.id === "sentinel-2") {
      return {
        ...source,
        state: sentinelReady
          ? "ready"
          : earthEngine.error
            ? "error"
            : "missing",
        detail: sentinelReady
          ? "Acquisitions brutes visibles · nuages et fumée conservés · dNBR différé"
          : earthEngine.error ||
            (earthEngine.ready
              ? "Aucune acquisition Sentinel-2 exploitable dans la fenêtre"
              : source.detail),
        lastAcquisition: earthEngine.latestSentinelAcquisition,
      };
    }
    if (source.id === "nasa-viirs") {
      const ready =
        earthEngine.ready ||
        nasaGibs.ready ||
        (firms.configured && !firms.error);
      return {
        ...source,
        state: ready ? "ready" : firms.error ? "error" : "missing",
        detail: hasLiveAlerts
          ? `${firms.alerts.length.toLocaleString("fr-FR")} détection${firms.alerts.length > 1 ? "s" : ""} · ${firms.availableSensorIds.length}/4 catalogues FIRMS${firms.warning ? ` · ${firms.warning}` : ""}`
          : earthEngine.ready
            ? "Couche thermique Earth Engine disponible"
            : nasaGibs.ready
              ? "Couche NOAA-20 active via NASA GIBS · points FIRMS à configurer"
              : firms.error || nasaGibs.error || source.detail,
        lastAcquisition:
          alerts[0]?.acquiredAt ??
          earthEngine.latestViirsAcquisition ??
          nasaGibs.latestAcquisition,
      };
    }
    if (source.id === "meteosat-frp") {
      return {
        ...source,
        state: meteosat.ready ? "ready" : "error",
        detail: meteosat.ready
          ? "FRP MSG/SEVIRI toutes les 15 minutes"
          : meteosat.error || source.detail,
        lastAcquisition: meteosat.latestAcquisition,
      };
    }
    if (source.id === "pyro-sdis") {
      const dataset = pyroSdis.datasets[0];
      return {
        ...source,
        state: pyroSdis.ready ? "ready" : "error",
        detail: pyroSdis.ready
          ? `${dataset?.totalImages.toLocaleString("fr-FR") ?? "33 636"} images annotées · référence IA`
          : pyroSdis.error || source.detail,
      };
    }
    if (source.id === "meteosat-risk") {
      return {
        ...source,
        state: fireRisk.ready ? "ready" : "error",
        detail: fireRisk.ready
          ? "Prévision quotidienne disponible jusqu'à J+9"
          : fireRisk.error || source.detail,
        lastAcquisition: fireRisk.validAt,
      };
    }
    return source;
  });

  const liveTimeline = [
    ...(nasaGibs.latestAcquisition
      ? [
          {
            id: `nasa-gibs-${nasaGibs.latestAcquisition}`,
            acquiredAt: nasaGibs.latestAcquisition,
            source: "VIIRS" as const,
            label: "Couche quotidienne NASA GIBS NOAA-20",
          },
        ]
      : []),
    ...(meteosat.latestAcquisition
      ? [
        {
          id: `meteosat-${meteosat.latestAcquisition}`,
          acquiredAt: meteosat.latestAcquisition,
          source: "METEOSAT" as const,
          label: "Acquisition Meteosat FRP",
        },
      ]
      : []),
    ...(fireRisk.validAt
      ? [
          {
            id: `meteosat-risk-${fireRisk.validAt}`,
            acquiredAt: fireRisk.validAt,
            source: "METEOSAT" as const,
            label: "Prévision Meteosat du risque feu",
          },
        ]
      : []),
  ];

  return {
    ...fallback,
    generatedAt: new Date().toISOString(),
    mode,
    modeLabel:
      mode === "live"
        ? "Surveillance active"
        : hasLiveAlerts
          ? "Alertes live · imagerie partielle"
          : meteosat.ready && nasaGibs.ready
            ? hasLiveAlerts
              ? "NASA + Meteosat live"
              : "NASA + Meteosat live · aucune anomalie réelle"
            : meteosat.ready
              ? hasLiveAlerts
                ? "Meteosat live · alertes FIRMS"
                : "Meteosat live · aucune anomalie réelle"
            : hasLiveAlerts
              ? "Alertes FIRMS réelles · imagerie partielle"
              : "Imagerie réelle · aucune anomalie réelle",
    alerts,
    alertFeed: {
      provider: "NASA FIRMS",
      state: firms.error ? "error" : firms.configured ? "ready" : "missing",
      detail: firms.error
        ? firms.error
        : firms.configured
          ? hasLiveAlerts
            ? `${firms.alerts.length.toLocaleString("fr-FR")} anomalie${firms.alerts.length > 1 ? "s" : ""} réelle${firms.alerts.length > 1 ? "s" : ""} · ${firms.availableSensorIds.length}/4 catalogues reçus${firms.warning ? ` · ${firms.warning}` : ""}`
            : `Aucune anomalie réelle reçue sur ${fallback.period.label.toLocaleLowerCase("fr-FR")}`
          : "Clé FIRMS requise pour les détections ponctuelles",
      sensorCounts: firms.sensorCounts,
    },
    layers: enrichFirmsLayers(
      mergeLayers(buildBaseLayers(country), [
        ...(nasaGibs.layer ? [nasaGibs.layer] : []),
        ...(meteosat.layer ? [meteosat.layer] : []),
        ...(fireRisk.layer ? [fireRisk.layer] : []),
        ...earthEngine.layers,
      ]),
      firms.sensorCounts,
      new Set(firms.availableSensorIds),
    ),
    sources,
    timeline: buildTimeline(alerts, liveTimeline),
    referenceDatasets: pyroSdis.datasets,
    notice:
      mode === "live"
        ? "Données satellitaires actives — confirmation humaine obligatoire."
        : hasLiveAlerts
          ? "Alertes FIRMS réelles et sources publiques actives — confirmation humaine obligatoire."
          : "Aucune anomalie ponctuelle réelle détectée dans la période. Aucun scénario simulé n’est affiché.",
  };
}
