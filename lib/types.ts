import type { CountryCode } from "@/lib/countries";

export type DashboardMode = "live" | "partial" | "offline";
export type DashboardRange = 1 | 7 | 14 | 30;
export type SourceState = "ready" | "missing" | "restricted" | "error";
export type FirmsSensorId =
  | "VIIRS_NOAA20_NRT"
  | "VIIRS_NOAA21_NRT"
  | "VIIRS_SNPP_NRT"
  | "MODIS_NRT";
export type FirmsSensorLabel =
  | "VIIRS NOAA-20"
  | "VIIRS NOAA-21"
  | "VIIRS S-NPP"
  | "MODIS";
export type CountryArea =
  | "north"
  | "south-west"
  | "south-east"
  | "west"
  | "east"
  | "center";
export type LayerKind =
  | "base"
  | "sentinel-natural"
  | "sentinel-swir"
  | "viirs"
  | "firms-points"
  | "meteosat-frp"
  | "fire-risk"
  | "burned-area"
  | "aircraft-firefighting"
  | "aircraft-helicopter"
  | "aircraft-civil"
  | "wind"
  | "cnes-model"
  | "camera";

export type AircraftCategory = "firefighting" | "helicopter" | "civil";

export interface AircraftTrackPoint {
  latitude: number;
  longitude: number;
  observedAt: string;
}

export interface LiveAircraft {
  id: string;
  hex: string;
  callsign: string | null;
  registration: string | null;
  typeCode: string | null;
  latitude: number;
  longitude: number;
  altitudeFeet: number | null;
  speedKnots: number | null;
  trackDegrees: number | null;
  verticalRateFeetPerMinute: number | null;
  squawk: string | null;
  emergency: string | null;
  category: AircraftCategory;
  isFirefighting: boolean;
  isHelicopter: boolean;
  isCivil: boolean;
  isMilitary: boolean;
  seenSeconds: number;
  updatedAt: string;
  track: AircraftTrackPoint[];
  source: "adsb.lol";
}

export interface AircraftPayload {
  generatedAt: string;
  countryCode: CountryCode;
  state: "ready" | "missing" | "error";
  detail: string;
  aircraft: LiveAircraft[];
  counts: Record<AircraftCategory, number>;
  source: {
    id: "adsb-aircraft";
    label: "Trafic ADS-B";
    provider: "adsb.lol";
    state: SourceState;
    detail: string;
    lastAcquisition: string | null;
    url: string;
  };
}

export interface WindPoint {
  id: string;
  latitude: number;
  longitude: number;
  speedKmh: number;
  gustKmh: number | null;
  directionDegrees: number;
  observedAt: string;
}

export interface WindPayload {
  generatedAt: string;
  countryCode: CountryCode;
  state: "ready" | "error";
  detail: string;
  points: WindPoint[];
  source: {
    id: "open-meteo-wind";
    label: "Vent à 10 m";
    provider: "Open-Meteo";
    state: SourceState;
    detail: string;
    lastAcquisition: string | null;
    url: string;
  };
}

export interface FireAlert {
  id: string;
  title: string;
  location: string;
  area: CountryArea;
  countryCode: CountryCode;
  latitude: number;
  longitude: number;
  acquiredAt: string;
  source: "NASA FIRMS" | "Sentinel-2";
  sensorId: FirmsSensorId | null;
  sensor: FirmsSensorLabel | null;
  resolutionMeters: number | null;
  confidence: "faible" | "nominale" | "élevée";
  fireRadiativePower: number | null;
  brightness: number | null;
  dayNight: "jour" | "nuit" | null;
}

export interface BurnedArea {
  id: string;
  firedAt: string;
  finalAt: string | null;
  country: string;
  province: string | null;
  commune: string | null;
  areaHectares: number | null;
  boundaryPointCount: number;
  polygons: Array<Array<[number, number]>>;
  source: "Copernicus EFFIS";
}

export interface LayerFrame {
  id: string;
  acquiredAt: string;
  label: string;
  tileUrl?: string | null;
  wmsTime?: string | null;
}

export interface MapLayer {
  id: string;
  label: string;
  kind: LayerKind;
  tileUrl: string | null;
  attribution?: string;
  defaultVisible: boolean;
  defaultOpacity: number;
  disabled: boolean;
  detail: string;
  acquiredAt?: string | null;
  frames?: LayerFrame[];
  wms?: {
    url: string;
    layers: string;
    format: string;
    transparent: boolean;
    version: string;
    styles: string;
    time?: string | null;
  };
}

export interface SourceStatus {
  id: string;
  label: string;
  provider: string;
  state: SourceState;
  detail: string;
  lastAcquisition?: string | null;
  url?: string;
}

export interface TimelineEvent {
  id: string;
  acquiredAt: string;
  source: "S2" | "VIIRS" | "METEOSAT" | "PRODALIS";
  label: string;
}

export interface ReferenceAnnotation {
  classId: number;
  centerX: number;
  centerY: number;
  width: number;
  height: number;
}

export interface ReferenceSample {
  id: string;
  imageUrl: string;
  imageName: string;
  partner: string;
  camera: string;
  capturedAt: string | null;
  annotations: ReferenceAnnotation[];
}

export interface ReferenceDataset {
  id: string;
  label: string;
  provider: string;
  description: string;
  totalImages: number;
  smokeImages: number | null;
  smokeInstances: number | null;
  isOperational: boolean;
  url: string;
  samples: ReferenceSample[];
}

export interface DashboardPayload {
  generatedAt: string;
  mode: DashboardMode;
  modeLabel: string;
  period: {
    range: DashboardRange;
    label: string;
    start: string;
    end: string;
  };
  region: {
    code: CountryCode;
    name: string;
    center: [number, number];
    zoom: number;
    bbox: [number, number, number, number];
  };
  alerts: FireAlert[];
  alertFeed: {
    provider: "NASA FIRMS";
    state: "ready" | "missing" | "error";
    detail: string;
    sensorCounts?: Partial<Record<FirmsSensorId, number>>;
    coverage?: { available: number; total: number };
  };
  layers: MapLayer[];
  sources: SourceStatus[];
  timeline: TimelineEvent[];
  referenceDatasets: ReferenceDataset[];
  notice: string;
}
