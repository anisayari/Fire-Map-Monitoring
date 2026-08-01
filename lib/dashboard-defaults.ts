import type {
  DashboardPayload,
  FireAlert,
  MapLayer,
  SourceStatus,
  TimelineEvent,
  DashboardRange,
} from "@/lib/types";
import { resolveDashboardWindow } from "@/lib/dashboard-window";
import type { MonitoredCountry } from "@/lib/countries";

export function buildBaseLayers(country: MonitoredCountry): MapLayer[] {
  return [
    {
      id: "world-imagery",
      label: "Imagerie satellite",
      kind: "base",
      tileUrl:
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      attribution:
        'Tiles © Esri — Sources: Esri, Maxar, Earthstar Geographics · ADS-B © <a href="https://adsb.lol/">adsb.lol</a> (ODbL)',
      defaultVisible: true,
      defaultOpacity: 0.78,
      disabled: false,
      detail: "Fond cartographique Esri World Imagery",
    },
    {
      id: "sentinel-2-natural",
      label: "Sentinel-2 couleur naturelle",
      kind: "sentinel-natural",
      tileUrl: null,
      defaultVisible: true,
      defaultOpacity: 0.92,
      disabled: true,
      detail: "Connexion Earth Engine requise",
    },
    {
      id: "sentinel-2-swir",
      label: "Sentinel-2 SWIR",
      kind: "sentinel-swir",
      tileUrl: null,
      defaultVisible: false,
      defaultOpacity: 0.7,
      disabled: true,
      detail: "Connexion Earth Engine requise",
    },
    {
      id: "nasa-viirs",
      label: "Thermique NASA GIBS",
      kind: "viirs",
      tileUrl: null,
      defaultVisible: true,
      defaultOpacity: 1,
      disabled: false,
      detail: "Couche réelle NOAA-20 via NASA GIBS",
    },
    {
      id: "firms-noaa20",
      label: "FIRMS · VIIRS NOAA-20",
      kind: "firms-points",
      tileUrl: null,
      defaultVisible: true,
      defaultOpacity: 1,
      disabled: false,
      detail: "Foyers actifs · résolution 375 m",
    },
    {
      id: "firms-noaa21",
      label: "FIRMS · VIIRS NOAA-21",
      kind: "firms-points",
      tileUrl: null,
      defaultVisible: true,
      defaultOpacity: 1,
      disabled: false,
      detail: "Foyers actifs · résolution 375 m",
    },
    {
      id: "firms-snpp",
      label: "FIRMS · VIIRS S-NPP",
      kind: "firms-points",
      tileUrl: null,
      defaultVisible: true,
      defaultOpacity: 1,
      disabled: false,
      detail: "Foyers actifs · résolution 375 m",
    },
    {
      id: "firms-modis",
      label: "FIRMS · MODIS",
      kind: "firms-points",
      tileUrl: null,
      defaultVisible: true,
      defaultOpacity: 1,
      disabled: false,
      detail: "Foyers actifs · résolution 1 km",
    },
    {
      id: "effis-burned-history",
      label: "Historique des zones brûlées",
      kind: "burned-area",
      tileUrl: null,
      defaultVisible: true,
      defaultOpacity: 0.66,
      disabled: !country.coverage.effis,
      detail: country.coverage.effis
        ? "Périmètres noirs désactivables · géométrie EFFIS intégrale"
        : "EFFIS n’est pas disponible pour ce pays",
    },
    {
      id: "aircraft-firefighting",
      label: "Canadair et moyens de secours",
      kind: "aircraft-firefighting",
      tileUrl: null,
      defaultVisible: true,
      defaultOpacity: 1,
      disabled: !country.coverage.aircraft,
      detail: country.coverage.aircraft
        ? "Moyens aériens identifiés dans le flux ADS-B"
        : "Suivi aérien configuré pour la France",
    },
    {
      id: "aircraft-helicopters",
      label: "Hélicoptères",
      kind: "aircraft-helicopter",
      tileUrl: null,
      defaultVisible: true,
      defaultOpacity: 1,
      disabled: !country.coverage.aircraft,
      detail: country.coverage.aircraft
        ? "Tous les rotorcraft ADS-B captés"
        : "Suivi aérien configuré pour la France",
    },
    {
      id: "aircraft-civil",
      label: "Aviation civile",
      kind: "aircraft-civil",
      tileUrl: null,
      defaultVisible: true,
      defaultOpacity: 1,
      disabled: !country.coverage.aircraft,
      detail: country.coverage.aircraft
        ? "Avions civils ADS-B en vol · trajectoires observées"
        : "Suivi aérien configuré pour la France",
    },
    {
      id: "wind-10m",
      label: "Vent au sol",
      kind: "wind",
      tileUrl: null,
      attribution:
        'Données météo © <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo</a>',
      defaultVisible: true,
      defaultOpacity: 0.78,
      disabled: false,
      detail: "Vitesse, rafales et direction du vent à 10 m · Open-Meteo",
    },
    {
      id: "meteosat-frp",
      label: "Meteosat FRP",
      kind: "meteosat-frp",
      tileUrl: null,
      defaultVisible: true,
      defaultOpacity: 0.9,
      disabled: true,
      detail: "Connexion au WMS LSA SAF en cours",
    },
    {
      id: "meteosat-risk",
      label: "Risque feu Meteosat",
      kind: "fire-risk",
      tileUrl: null,
      defaultVisible: false,
      defaultOpacity: 0.68,
      disabled: true,
      detail: "Prévision LSA SAF indisponible",
    },
    {
      id: "burned-area",
      label: "Zones brûlées",
      kind: "burned-area",
      tileUrl: null,
      defaultVisible: false,
      defaultOpacity: 0.8,
      disabled: true,
      detail: "Calcul dNBR différé pour préserver le timelapse national",
    },
    {
      id: "cnes-jufeo",
      label: "CNES JUFEO",
      kind: "cnes-model",
      tileUrl: null,
      defaultVisible: false,
      defaultOpacity: 0.8,
      disabled: true,
      detail: "Projet CNES sans API publique",
    },
    {
      id: "prodalis",
      label: "Caméras PRODALIS",
      kind: "camera",
      tileUrl: null,
      defaultVisible: false,
      defaultOpacity: 1,
      disabled: true,
      detail: "Accès restreint au SDIS 40",
    },
  ];
}

export function buildDefaultSources(country: MonitoredCountry): SourceStatus[] {
  return [
    {
      id: "earth-engine",
      label: "Earth Engine",
      provider: "Google",
      state: "missing",
      detail: "Compte de service non configuré",
      url: "https://earthengine.google.com/",
    },
    {
      id: "nasa-viirs",
      label: "NASA FIRMS",
      provider: "NASA · NOAA-20 · NOAA-21 · S-NPP · MODIS",
      state: "missing",
      detail: "Quatre catalogues disponibles avec une clé FIRMS",
      url: "https://firms.modaps.eosdis.nasa.gov/",
    },
    {
      id: "sentinel-2",
      label: "Sentinel-2",
      provider: "ESA / Copernicus",
      state: "missing",
      detail: "Disponible via Earth Engine",
      url: "https://dataspace.copernicus.eu/",
    },
    {
      id: "meteosat-frp",
      label: "Meteosat FRP",
      provider: "EUMETSAT · LSA SAF",
      state: "missing",
      detail: "Service WMS public MSG/SEVIRI",
      url: "https://lsa-saf.eumetsat.int/en/data/products/fire-products/",
    },
    {
      id: "pyro-sdis",
      label: "Pyro-SDIS",
      provider: "Pyronear · SDIS",
      state: "missing",
      detail: "Corpus de référence IA, non temps réel",
      url: "https://huggingface.co/datasets/pyronear/pyro-sdis",
    },
    {
      id: "meteosat-risk",
      label: "Risque feu",
      provider: "EUMETSAT · LSA SAF",
      state: "missing",
      detail: "Prévision de danger quotidienne J0 à J+9",
      url: "https://lsa-saf.eumetsat.int/en/data/map-service/",
    },
    {
      id: "effis-burned-history",
      label: "Périmètres brûlés",
      provider: "Copernicus EFFIS",
      state: country.coverage.effis ? "ready" : "missing",
      detail: country.coverage.effis
        ? "Historique officiel chargé à la demande sur la zone visible"
        : "Hors couverture EFFIS pour ce pays",
      url: "https://forest-fire.emergency.copernicus.eu/",
    },
    {
      id: "adsb-aircraft",
      label: "Trafic ADS-B",
      provider: "adsb.lol",
      state: country.coverage.aircraft ? "missing" : "restricted",
      detail: country.coverage.aircraft
        ? "Connexion au flux aérien en cours"
        : "Couverture aérienne activée pour la France",
      url: "https://api.adsb.lol/",
    },
    {
      id: "cnes-jufeo",
      label: "CNES JUFEO",
      provider: "CNES · Thales",
      state: "restricted",
      detail: "Démonstrateur réservé, aucune API publique",
      url: "https://geodes.cnes.fr/projects/jufeo/",
    },
    {
      id: "prodalis",
      label: "PRODALIS",
      provider: "SDIS 40",
      state: "restricted",
      detail: "Aucun flux public connecté",
      url: "https://www.sdis40.fr/",
    },
  ];
}

export function buildTimeline(
  alerts: FireAlert[],
  liveEvents: TimelineEvent[] = [],
): TimelineEvent[] {
  return [
    ...alerts.slice(0, 3).map((alert) => ({
      id: `alert-${alert.id}`,
      acquiredAt: alert.acquiredAt,
      source: "VIIRS" as const,
      label: alert.title,
    })),
    ...liveEvents,
  ].sort(
    (left, right) =>
      new Date(left.acquiredAt).getTime() -
      new Date(right.acquiredAt).getTime(),
  );
}

export function buildUnavailablePayload(
  range: DashboardRange,
  country: MonitoredCountry,
): DashboardPayload {
  const window = resolveDashboardWindow(range);
  return {
    generatedAt: new Date().toISOString(),
    mode: "offline",
    modeLabel: "Sources indisponibles",
    period: {
      range,
      label: window.label,
      start: window.start.toISOString(),
      end: window.end.toISOString(),
    },
    region: {
      code: country.code,
      name: country.names.fr,
      center: country.center,
      zoom: country.zoom,
      bbox: country.bbox,
    },
    alerts: [],
    alertFeed: {
      provider: "NASA FIRMS",
      state: "missing",
      detail: "Clé FIRMS non configurée",
    },
    layers: buildBaseLayers(country),
    sources: buildDefaultSources(country),
    timeline: [],
    referenceDatasets: [],
    notice: `Aucune source réelle disponible pour ${country.names.fr} sur ${window.label.toLocaleLowerCase("fr-FR")}. Aucune donnée simulée n’est affichée.`,
  };
}
