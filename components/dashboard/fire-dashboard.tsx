"use client";

import dynamic from "next/dynamic";
import {
  Bell,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  CloudSun,
  Database,
  Flame,
  Layers3,
  LoaderCircle,
  Map as MapIcon,
  Pause,
  Plane,
  Play,
  RefreshCw,
  Satellite,
  Settings2,
  ShieldCheck,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import type {
  AircraftPayload,
  DashboardPayload,
  DashboardRange,
  FireAlert,
  LayerKind,
  LiveAircraft,
  MapLayer,
  SourceStatus,
} from "@/lib/types";
import {
  DEFAULT_COUNTRY_CODE,
  isCountryCode,
  getCountry,
  getCountryName,
  type AppLanguage,
  type CountryCode,
} from "@/lib/countries";
import {
  formatAlertLocation,
  getLayerCopy,
  LANGUAGE_TAGS,
  translate,
  translateConfidence,
} from "@/lib/i18n";
import { HowToPanel, SettingsPanel } from "@/components/dashboard/config-panels";
import {
  checkAircraft,
  checkDashboard,
  nextDetectionHistory,
  type DetectionHistory,
  DEFAULT_REFRESH_PREFERENCES,
  readRefreshPreferences,
  RefreshRequest,
  type RefreshPreferences,
  type RefreshSourceId,
} from "@/lib/dashboard-refresh";
import { buildUnavailablePayload } from "@/lib/dashboard-defaults";

const FireMap = dynamic(
  () => import("@/components/map/fire-map").then((module) => module.FireMap),
  {
    ssr: false,
    loading: () => (
      <div className="map-loading">
        <LoaderCircle className="spin" aria-hidden="true" />
        <span>Fire Map Monitoring</span>
      </div>
    ),
  },
);

type TimelineMode = "all" | "sentinel";
type AlertWindowMode = "cumulative" | "last24h";

interface ImageryMoment {
  acquiredAt: string;
  sources: string[];
}

const layerIcons: Record<LayerKind, typeof Satellite> = {
  base: MapIcon,
  "sentinel-natural": Satellite,
  "sentinel-swir": Satellite,
  viirs: Satellite,
  "firms-points": Flame,
  "meteosat-frp": CloudSun,
  "fire-risk": CloudSun,
  "burned-area": Flame,
  "aircraft-firefighting": Flame,
  "aircraft-helicopter": Plane,
  "aircraft-civil": Plane,
  wind: CloudSun,
  "cnes-model": Satellite,
  camera: Database,
};

const headerServices = [
  { id: "sentinel-2", label: "Sentinel-2" },
  { id: "nasa-viirs", label: "NASA FIRMS" },
  { id: "effis-burned-history", label: "EFFIS" },
  { id: "meteosat-frp", label: "Meteosat" },
  { id: "adsb-aircraft", label: "ADS-B" },
] as const;

function formatTimestamp(
  value: string | null | undefined,
  language: AppLanguage,
) {
  if (!value) return translate(language, "unavailable");
  return new Intl.DateTimeFormat(LANGUAGE_TAGS[language], {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function formatTime(value: string, language: AppLanguage) {
  return new Intl.DateTimeFormat(LANGUAGE_TAGS[language], {
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function relativeTime(value: string, language: AppLanguage) {
  const minutes = Math.max(
    0,
    Math.round((Date.now() - new Date(value).getTime()) / 60_000),
  );
  const formatter = new Intl.RelativeTimeFormat(LANGUAGE_TAGS[language], {
    numeric: "always",
  });
  if (minutes < 60) return formatter.format(-minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (hours < 24) return formatter.format(-hours, "hour");
  return formatter.format(-Math.round(hours / 24), "day");
}

function collectImageryMoments(
  payload: DashboardPayload,
  mode: TimelineMode = "all",
): ImageryMoment[] {
  const moments = new Map<string, Set<string>>();
  const sentinelNaturalAvailable = payload.layers.some(
    (layer) => layer.kind === "sentinel-natural" && layer.frames?.length,
  );

  for (const layer of payload.layers) {
    if (
      mode === "sentinel" &&
      (sentinelNaturalAvailable
        ? layer.kind !== "sentinel-natural"
        : layer.kind !== "sentinel-swir")
    ) {
      continue;
    }
    for (const frame of layer.frames ?? []) {
      const sources = moments.get(frame.acquiredAt) ?? new Set<string>();
      sources.add(frame.label);
      moments.set(frame.acquiredAt, sources);
    }
  }

  return [...moments.entries()]
    .map(([acquiredAt, sources]) => ({
      acquiredAt,
      sources: [...sources],
    }))
    .sort(
      (left, right) =>
        new Date(left.acquiredAt).getTime() -
        new Date(right.acquiredAt).getTime(),
    );
}

async function requestDashboard(
  days: DashboardRange,
  country: CountryCode,
  signal: AbortSignal,
) {
  const params = new URLSearchParams({
    days: String(days),
    country,
    t: String(Date.now()),
  });
  const response = await fetch(`/api/dashboard?${params}`, {
    cache: "no-store",
    signal,
  });
  if (!response.ok) throw new Error(`API ${response.status}`);
  return checkDashboard(await response.json(), country, days);
}

async function requestAircraft(country: CountryCode, signal: AbortSignal) {
  const params = new URLSearchParams({
    country,
    t: String(Date.now()),
  });
  const response = await fetch(`/api/aircraft?${params}`, {
    cache: "no-store",
    signal,
  });
  if (!response.ok) throw new Error(`ADS-B API ${response.status}`);
  return checkAircraft(await response.json(), country);
}

function ServiceStrip({
  sources,
  initializingSources,
  coverageNotice,
  language,
}: {
  sources: SourceStatus[];
  coverageNotice: string | null;
  initializingSources: ReadonlySet<string>;
  language: AppLanguage;
}) {
  const sourceById = new Map(sources.map((source) => [source.id, source]));
  const stateLabels = {
    ready: translate(language, "stateReady"),
    missing: translate(language, "stateMissing"),
    restricted: translate(language, "stateRestricted"),
    error: translate(language, "stateError"),
    loading: translate(language, "stateInitializing"),
  };

  return (
    <div
      className="service-strip"
      aria-label={translate(language, "servicesStatus")}
    >
      {headerServices.map((service) => {
        const source = sourceById.get(service.id);
        const sourceState = source?.state ?? "missing";
        const state =
          initializingSources.has(service.id) && sourceState !== "restricted"
            ? "loading"
            : sourceState;
        const partial = service.id === "nasa-viirs" && state === "ready" && coverageNotice;
        const label = `${service.label} · ${partial || stateLabels[state]}`;
        return (
          <span
            className={`service-pill service-pill-${partial ? "partial" : state}`}
            role="img"
            aria-label={label}
            title={label}
            key={service.id}
          >
            <i aria-hidden="true" />
            <span>{service.label}</span>
          </span>
        );
      })}
    </div>
  );
}

function LayerPanel({
  layers,
  visibleLayers,
  opacities,
  onToggle,
  onOpacity,
  onClose,
  language,
}: {
  layers: MapLayer[];
  visibleLayers: Set<string>;
  opacities: Record<string, number>;
  onToggle: (layer: MapLayer) => void;
  onOpacity: (id: string, opacity: number) => void;
  onClose: () => void;
  language: AppLanguage;
}) {
  const layerGroups = [
    {
      id: "imagery",
      label: translate(language, "imagery"),
      layers: layers.filter(
        (layer) =>
          layer.kind === "sentinel-natural" ||
          layer.kind === "sentinel-swir" ||
          layer.kind === "viirs" ||
          layer.kind === "meteosat-frp",
      ),
    },
    {
      id: "activity",
      label: translate(language, "fireActivity"),
      layers: layers.filter(
        (layer) =>
          layer.kind === "firms-points" ||
          layer.id === "effis-burned-history",
      ),
    },
    {
      id: "air-traffic",
      label: translate(language, "airTraffic"),
      layers: layers.filter(
        (layer) =>
          layer.kind === "aircraft-firefighting" ||
          layer.kind === "aircraft-helicopter" ||
          layer.kind === "aircraft-civil",
      ),
    },
    {
      id: "analysis",
      label: translate(language, "analysis"),
      layers: layers.filter(
        (layer) =>
          ![
            "sentinel-natural",
            "sentinel-swir",
            "viirs",
            "meteosat-frp",
            "firms-points",
            "aircraft-firefighting",
            "aircraft-helicopter",
            "aircraft-civil",
          ].includes(layer.kind) && layer.id !== "effis-burned-history",
      ),
    },
  ].filter((group) => group.layers.length > 0);

  return (
    <aside
      className="floating-layer-panel"
      aria-label={translate(language, "layers")}
    >
      <div className="floating-panel-heading">
        <span>{translate(language, "layers")}</span>
        <button
          onClick={onClose}
          aria-label={translate(language, "closeLayers")}
        >
          <X size={17} />
        </button>
      </div>
      <div className="floating-layer-list">
        {layerGroups.map((group) => (
          <section className="floating-layer-group" key={group.id}>
            <div className="floating-layer-group-title">
              <span>{group.label}</span>
              <small>
                {
                  group.layers.filter((layer) => visibleLayers.has(layer.id))
                    .length
                }
                /{group.layers.length}
              </small>
            </div>
            {group.layers.map((layer) => {
              const Icon = layerIcons[layer.kind] ?? MapIcon;
              const checked = visibleLayers.has(layer.id);
              const copy = getLayerCopy(language, layer.id, layer);
              return (
                <div
                  className={`floating-layer-row ${layer.disabled ? "is-disabled" : ""}`}
                  key={layer.id}
                >
                  <button
                    className="floating-layer-toggle"
                    data-layer-id={layer.id}
                    onClick={() => onToggle(layer)}
                    disabled={layer.disabled}
                    aria-pressed={checked}
                  >
                    <span className={`mini-check ${checked ? "is-checked" : ""}`}>
                      {checked ? <Check size={12} strokeWidth={3} /> : null}
                    </span>
                    <Icon size={17} />
                    <span>
                      <strong>{copy.label}</strong>
                      <small>{copy.detail}</small>
                    </span>
                  </button>
                  {!layer.disabled &&
                  checked &&
                  (layer.tileUrl ||
                    layer.wms ||
                    layer.id === "effis-burned-history") ? (
                    <label className="floating-opacity-control">
                      <span className="sr-only">
                        {translate(language, "opacity")} {copy.label}
                      </span>
                      <input
                        type="range"
                        min="0"
                        max="100"
                        value={Math.round(
                          (opacities[layer.id] ?? layer.defaultOpacity) * 100,
                        )}
                        onChange={(event) =>
                          onOpacity(layer.id, Number(event.target.value) / 100)
                        }
                      />
                      <span>
                        {Math.round(
                          (opacities[layer.id] ?? layer.defaultOpacity) * 100,
                        )}
                        %
                      </span>
                    </label>
                  ) : null}
                </div>
              );
            })}
          </section>
        ))}
      </div>
    </aside>
  );
}

function NotificationDropdown({
  alerts,
  feedNotice,
  unreadIds,
  open,
  onToggle,
  onSelect,
  onMarkAllRead,
  language,
}: {
  alerts: FireAlert[];
  feedNotice: string | null;
  unreadIds: Set<string>;
  open: boolean;
  onToggle: () => void;
  onSelect: (alert: FireAlert) => void;
  onMarkAllRead: () => void;
  language: AppLanguage;
}) {
  const unreadCount = unreadIds.size;
  const trigger = useRef<HTMLButtonElement>(null);

  return (
    <div
      className="notification-shell"
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          event.preventDefault();
          trigger.current?.focus();
          onToggle();
        }
      }}
      onBlur={(event) => {
        if (open && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) onToggle();
      }}
    >
      <button
        className={`notification-trigger ${open ? "is-open" : ""}`}
        onClick={onToggle}
        aria-expanded={open}
        ref={trigger}
        aria-controls={open ? "notification-dropdown" : undefined}
        aria-label={unreadCount ? `${translate(language, "alerts")} · ${unreadCount}` : translate(language, "alerts")}
      >
        <Bell size={18} />
        <span>{translate(language, "alerts")}</span>
        {unreadCount ? (
          <span className="notification-count">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        ) : null}
      </button>
      {open ? (
        <section
          className="notification-dropdown"
          id="notification-dropdown"
          aria-label={translate(language, "newDetections")}
        >
          <div className="notification-heading">
            <span>
              <strong>{translate(language, "newDetections")}</strong>
              <small>{translate(language, "autoUpdate")}</small>
            </span>
            {unreadCount ? (
              <button onClick={() => {
                trigger.current?.focus();
                onMarkAllRead();
              }}>
                {translate(language, "markAllRead")}
              </button>
            ) : null}
          </div>
          <div className="notification-list">
            {feedNotice && alerts.length > 0 ? (
              <div className="notification-empty" role="status">{feedNotice}</div>
            ) : null}
            {alerts.slice(0, 8).map((alert) => {
              const isUnread = unreadIds.has(alert.id);
              return (
                <button
                  className={`notification-row ${isUnread ? "is-unread" : ""}`}
                  onClick={() => {
                    trigger.current?.focus();
                    onSelect(alert);
                  }}
                  key={alert.id}
                >
                  <span
                    className={`severity-dot severity-${alert.confidence}`}
                    aria-hidden="true"
                  />
                  <span>
                    <strong>
                      {formatAlertLocation(
                        language,
                        alert.area,
                        alert.countryCode,
                      )}
                    </strong>
                    <small>
                      {formatTimestamp(alert.acquiredAt, language)} ·{" "}
                      {alert.sensor ?? alert.source}
                    </small>
                  </span>
                  <span className="notification-time">
                    {formatTime(alert.acquiredAt, language)}
                    {isUnread ? (
                      <i aria-label={translate(language, "unread")} />
                    ) : null}
                  </span>
                </button>
              );
            })}
            {!alerts.length ? (
              <div className="notification-empty">
                {feedNotice ?? translate(language, "noDetections")}
              </div>
            ) : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function SelectedAlertCard({
  alert,
  onClose,
  onCenter,
  onInspectSentinel,
  language,
}: {
  alert: FireAlert;
  onClose: () => void;
  onCenter: () => void;
  onInspectSentinel: () => void;
  language: AppLanguage;
}) {
  return (
    <section
      className="map-alert-card"
      aria-label={translate(language, "fireInformation")}
    >
      <div className="map-alert-card-heading">
        <span className="alert-pulse" />
        <strong>{translate(language, "thermalAnomaly")}</strong>
        <button
          onClick={onClose}
          aria-label={translate(language, "closeInformation")}
        >
          <X size={16} />
        </button>
      </div>
      <div className="map-alert-coordinate">
        {alert.latitude.toFixed(4)}° N, {Math.abs(alert.longitude).toFixed(4)}°{" "}
        {alert.longitude < 0 ? "O" : "E"}
      </div>
      <div className="map-alert-source">
        <span>
          <Satellite size={14} /> {alert.sensor ?? alert.source}
        </span>
        <span>{formatTimestamp(alert.acquiredAt, language)}</span>
      </div>
      <dl className="map-alert-facts">
        <div>
          <dt>{translate(language, "acquisition")}</dt>
          <dd>{relativeTime(alert.acquiredAt, language)}</dd>
        </div>
        <div>
          <dt>{translate(language, "confidence")}</dt>
          <dd className={`confidence confidence-${alert.confidence}`}>
            {translateConfidence(language, alert.confidence)}
          </dd>
        </div>
        <div>
          <dt>FRP</dt>
          <dd className="frp">
            {alert.fireRadiativePower !== null
              ? `${alert.fireRadiativePower.toFixed(0)} MW`
              : "—"}
          </dd>
        </div>
      </dl>
      <div className="map-alert-actions">
        <button onClick={onCenter}>
          <MapIcon size={15} /> {translate(language, "center")}
        </button>
        <button onClick={onInspectSentinel}>
          <Satellite size={15} /> Sentinel
        </button>
      </div>
    </section>
  );
}

function AircraftCard({
  aircraft,
  onClose,
  onCenter,
  language,
}: {
  aircraft: LiveAircraft;
  onClose: () => void;
  onCenter: () => void;
  language: AppLanguage;
}) {
  const categoryLabel = aircraft.isFirefighting
    ? translate(language, "aircraftFirefighting")
    : aircraft.isHelicopter
      ? translate(language, "helicopters")
      : translate(language, "civilAircraft");

  return (
    <section
      className={`map-alert-card aircraft-card aircraft-card-${aircraft.category}`}
      aria-label={translate(language, "aircraftInformation")}
    >
      <div className="map-alert-card-heading">
        <span className="aircraft-live-dot" />
        <strong>{categoryLabel}</strong>
        <button
          onClick={onClose}
          aria-label={translate(language, "closeAircraftInformation")}
        >
          <X size={16} />
        </button>
      </div>
      <div className="map-alert-coordinate">
        {aircraft.latitude.toFixed(4)}° N, {Math.abs(aircraft.longitude).toFixed(4)}°{" "}
        {aircraft.longitude < 0 ? "O" : "E"}
      </div>
      <div className="map-alert-source">
        <span>
          <Plane size={14} /> adsb.lol
        </span>
        <span>{formatTimestamp(aircraft.updatedAt, language)}</span>
      </div>
      <dl className="map-alert-facts aircraft-identity-facts">
        <div>
          <dt>{translate(language, "callsign")}</dt>
          <dd>{aircraft.callsign ?? "—"}</dd>
        </div>
        <div>
          <dt>{translate(language, "registration")}</dt>
          <dd>{aircraft.registration ?? "—"}</dd>
        </div>
        <div>
          <dt>{translate(language, "aircraftType")}</dt>
          <dd>{aircraft.typeCode ?? "—"}</dd>
        </div>
      </dl>
      <dl className="map-alert-facts">
        <div>
          <dt>{translate(language, "altitude")}</dt>
          <dd>
            {aircraft.altitudeFeet !== null
              ? `${Math.round(aircraft.altitudeFeet).toLocaleString(
                  LANGUAGE_TAGS[language],
                )} ft`
              : "—"}
          </dd>
        </div>
        <div>
          <dt>{translate(language, "speed")}</dt>
          <dd>
            {aircraft.speedKnots !== null
              ? `${Math.round(aircraft.speedKnots)} kt`
              : "—"}
          </dd>
        </div>
        <div>
          <dt>{translate(language, "lastPosition")}</dt>
          <dd>{relativeTime(aircraft.updatedAt, language)}</dd>
        </div>
      </dl>
      <div className="map-alert-actions">
        <button onClick={onCenter}>
          <MapIcon size={15} /> {translate(language, "center")}
        </button>
      </div>
    </section>
  );
}

function FloatingTimeline({
  days,
  onDaysChange,
  moments,
  selectedTime,
  onTimeChange,
  isPlaying,
  onPlayingChange,
  mode,
  onModeChange,
  language,
}: {
  days: DashboardRange;
  onDaysChange: (days: DashboardRange) => void;
  moments: ImageryMoment[];
  selectedTime: string | null;
  onTimeChange: (value: string) => void;
  isPlaying: boolean;
  onPlayingChange: (value: boolean) => void;
  mode: TimelineMode;
  onModeChange: (mode: TimelineMode) => void;
  language: AppLanguage;
}) {
  const selectedIndex = Math.max(
    0,
    moments.findIndex((moment) => moment.acquiredAt === selectedTime),
  );
  const selectedMoment = moments[selectedIndex] ?? null;

  const moveTo = (offset: number) => {
    const nextIndex = Math.max(
      0,
      Math.min(moments.length - 1, selectedIndex + offset),
    );
    const nextMoment = moments[nextIndex];
    if (nextMoment) {
      onPlayingChange(false);
      onTimeChange(nextMoment.acquiredAt);
    }
  };

  return (
    <section
      className="floating-timeline"
      aria-label={translate(language, "satelliteEvolution")}
    >
      <div className="floating-timeline-topline">
        <span>
          <strong>
            {mode === "sentinel"
              ? translate(language, "sentinelEvolution")
              : translate(language, "satelliteEvolution")}
          </strong>
          <small>
            {translate(
              language,
              moments.length === 1
                ? "realAcquisition"
                : "realAcquisitions",
              { count: moments.length },
            )}
          </small>
        </span>
        <time>
          {selectedMoment
            ? formatTimestamp(selectedMoment.acquiredAt, language)
            : translate(language, "noAcquisition")}
        </time>
        <div className="floating-timeline-options">
          <select
            value={days}
            onChange={(event) =>
              onDaysChange(Number(event.target.value) as DashboardRange)
            }
            aria-label={translate(language, "period")}
          >
            <option value={1}>24 h</option>
            <option value={7}>{translate(language, "sevenDays")}</option>
            <option value={14}>{translate(language, "fourteenDays")}</option>
            <option value={30}>{translate(language, "thirtyDays")}</option>
          </select>
          <button
            className={mode === "sentinel" ? "is-active" : ""}
            onClick={() => onModeChange(mode === "sentinel" ? "all" : "sentinel")}
            aria-pressed={mode === "sentinel"}
          >
            S2
          </button>
        </div>
      </div>
      <div className="floating-timeline-controls">
        <button
          onClick={() => moveTo(-1)}
          disabled={selectedIndex <= 0}
          aria-label={translate(language, "previousAcquisition")}
        >
          <ChevronLeft size={16} />
        </button>
        <button
          className="floating-play-button"
          onClick={() => onPlayingChange(!isPlaying)}
          disabled={moments.length < 2}
          aria-label={
            isPlaying
              ? translate(language, "pause")
              : translate(language, "playEvolution")
          }
        >
          {isPlaying ? (
            <Pause size={16} />
          ) : (
            <Play size={16} fill="currentColor" />
          )}
        </button>
        <label>
          <span className="sr-only">
            {translate(language, "displayedAcquisition")}
          </span>
          <input
            type="range"
            min="0"
            max={Math.max(0, moments.length - 1)}
            step="1"
            value={selectedIndex}
            disabled={!moments.length}
            onChange={(event) => {
              onPlayingChange(false);
              const moment = moments[Number(event.target.value)];
              if (moment) onTimeChange(moment.acquiredAt);
            }}
          />
        </label>
        <button
          onClick={() => moveTo(1)}
          disabled={selectedIndex >= moments.length - 1}
          aria-label={translate(language, "nextAcquisition")}
        >
          <ChevronRight size={16} />
        </button>
      </div>
    </section>
  );
}

export function FireDashboard({
  initialData,
}: {
  initialData: DashboardPayload;
}) {
  const [days, setDays] = useState<DashboardRange>(30);
  const [countryCode, setCountryCode] =
    useState<CountryCode>(DEFAULT_COUNTRY_CODE);
  const [language, setLanguage] = useState<AppLanguage>("fr");
  const [refreshPreferences, setRefreshPreferences] =
    useState<RefreshPreferences>(DEFAULT_REFRESH_PREFERENCES);
  const [data, setData] = useState<DashboardPayload>(initialData);
  const [aircraftData, setAircraftData] = useState<AircraftPayload | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedAircraftId, setSelectedAircraftId] = useState<string | null>(null);
  const [visibleLayers, setVisibleLayers] = useState<Set<string>>(
    () =>
      new Set(
        initialData.layers
          .filter((layer) => layer.defaultVisible && !layer.disabled)
          .map((layer) => layer.id),
      ),
  );
  const [opacities, setOpacities] = useState<Record<string, number>>(() =>
    Object.fromEntries(
      initialData.layers.map((layer) => [layer.id, layer.defaultOpacity]),
    ),
  );
  const [loading, setLoading] = useState(true);
  const [aircraftLoading, setAircraftLoading] = useState(true);
  const [isDataPending, startDataTransition] = useTransition();
  const [error, setError] = useState(false);
  const [aircraftError, setAircraftError] = useState(false);
  const [effisError, setEffisError] = useState(false);
  const [windError, setWindError] = useState(false);
  const [layerRefresh, setLayerRefresh] = useState(0);
  const [preferencesLoaded, setPreferencesLoaded] = useState(false);
  const [layersOpen, setLayersOpen] = useState(false);
  const [alertCardOpen, setAlertCardOpen] = useState(false);
  const [aircraftCardOpen, setAircraftCardOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [howToOpen, setHowToOpen] = useState(false);
  const [history, setHistory] = useState<DetectionHistory | null>(null);
  const unreadAlertIds = history?.unread ?? new Set<string>();
  const [centerRequest, setCenterRequest] = useState(0);
  const [focusZoom, setFocusZoom] = useState(10);
  const [selectedTime, setSelectedTime] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [timelineMode, setTimelineMode] = useState<TimelineMode>("all");
  const [alertWindowMode, setAlertWindowMode] =
    useState<AlertWindowMode>("cumulative");
  const timelineModeRef = useRef<TimelineMode>("all");
  // A 30-day window can require seven sequential 20-second FIRMS batches.
  const [dashboardRequest] = useState(() => new RefreshRequest(150_000));
  const [aircraftRequest] = useState(() => new RefreshRequest());
  const country = getCountry(countryCode);

  useEffect(() => {
    // Restore before fetching or persisting so the default country cannot
    // overwrite a stored choice or start an unnecessary first request.
    const timer = window.setTimeout(() => {
      try {
        const raw = window.localStorage.getItem("fire-map-monitoring-preferences-v1");
        const saved = raw && JSON.parse(raw);
        if (!saved || typeof saved !== "object") return;
        const code = isCountryCode(saved.country) ? saved.country : DEFAULT_COUNTRY_CODE;
        const range = [1, 7, 14, 30].includes(saved.observationDays)
          ? saved.observationDays : 30;
        if (["fr", "en", "es", "it"].includes(saved.language)) {
          setLanguage(saved.language);
        }
        setRefreshPreferences(readRefreshPreferences(saved.refresh));
        if (code !== DEFAULT_COUNTRY_CODE || range !== 30) {
          const selected = getCountry(code);
          setCountryCode(code);
          setDays(range);
          setAircraftLoading(selected.coverage.aircraft);
          setData(buildUnavailablePayload(range, selected));
        }
      } catch {
        // Private browsing or damaged preferences must not block live data.
      } finally {
        setPreferencesLoaded(true);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!preferencesLoaded) return;
    document.documentElement.lang = language;
    try {
      window.localStorage.setItem(
        "fire-map-monitoring-preferences-v1",
        JSON.stringify({
          country: countryCode,
          language,
          observationDays: days,
          refresh: refreshPreferences,
        }),
      );
    } catch {
      // Settings remain active for this page even when storage is disabled.
    }
  }, [countryCode, days, language, preferencesLoaded, refreshPreferences]);

  const recordIncomingAlerts = useCallback((payload: DashboardPayload) => {
    setHistory((previous) => nextDetectionHistory(previous, payload));
  }, []);

  const applyPayload = useCallback(
    (payload: DashboardPayload) => {
      startDataTransition(() => {
        recordIncomingAlerts(payload);
        setData(payload);
        setSelectedId((current) =>
          payload.alerts.some((alert) => alert.id === current)
            ? current
            : payload.alerts[0]?.id ?? null,
        );
        const nextVisibleLayers = new Set(
          payload.layers
            .filter((layer) => layer.defaultVisible && !layer.disabled)
            .map((layer) => layer.id),
        );
        if (timelineModeRef.current === "sentinel") {
          nextVisibleLayers.add("sentinel-2-natural");
          nextVisibleLayers.add("nasa-viirs");
          nextVisibleLayers.delete("sentinel-2-swir");
          nextVisibleLayers.delete("meteosat-frp");
        }
        setVisibleLayers(nextVisibleLayers);
        setOpacities(
          Object.fromEntries(
            payload.layers.map((layer) => [layer.id, layer.defaultOpacity]),
          ),
        );
        const moments = collectImageryMoments(payload);
        setSelectedTime(moments.at(-1)?.acquiredAt ?? payload.generatedAt);
        setIsPlaying(false);
      });
    },
    [recordIncomingAlerts],
  );

  const applyAircraftPayload = useCallback((payload: AircraftPayload) => {
    setAircraftData(payload);
    setSelectedAircraftId((current) =>
      current && payload.aircraft.some((aircraft) => aircraft.id === current)
        ? current
        : null,
    );
  }, []);

  const refreshAircraft = useCallback(() => {
    if (!country.coverage.aircraft) return;
    return aircraftRequest.run(
      (signal) => requestAircraft(countryCode, signal),
      {
        apply: (payload) => {
          setAircraftError(false);
          applyAircraftPayload(payload);
        },
        failed: () => {
          // A cached aircraft position must never appear to be live.
          setAircraftError(true);
          setAircraftData(null);
          setSelectedAircraftId(null);
          setAircraftCardOpen(false);
        },
        settled: () => setAircraftLoading(false),
      },
    );
  }, [aircraftRequest, applyAircraftPayload, country.coverage.aircraft, countryCode]);

  const loadDashboard = useCallback((background = false) => {
    return dashboardRequest.run(
      (signal) => requestDashboard(days, countryCode, signal),
      {
        apply: (payload) => {
          if (background) {
            recordIncomingAlerts(payload);
            setData(payload);
          } else {
            applyPayload(payload);
          }
          setError(false);
        },
        failed: () => setError(true),
        settled: () => setLoading(false),
      },
      !background,
    );
  }, [applyPayload, countryCode, dashboardRequest, days, recordIncomingAlerts]);

  const refreshDashboard = useCallback(() => {
    setLayerRefresh((current) => current + 1);
    setLoading(true);
    setError(false);
    setAircraftLoading(country.coverage.aircraft);
    void refreshAircraft();
    void loadDashboard();
  }, [country.coverage.aircraft, loadDashboard, refreshAircraft]);

  useEffect(() => {
    if (!preferencesLoaded) return;
    void loadDashboard();
    return () => dashboardRequest.cancel();
  }, [dashboardRequest, loadDashboard, preferencesLoaded]);

  useEffect(() => {
    if (!preferencesLoaded) return;
    void refreshAircraft();
    return () => aircraftRequest.cancel();
  }, [aircraftRequest, preferencesLoaded, refreshAircraft]);

  useEffect(() => {
    if (!preferencesLoaded) return;
    const timers = (
      Object.entries(refreshPreferences) as Array<
        [RefreshSourceId, number]
      >
    )
      .filter(([source, minutes]) => {
        if (minutes <= 0) return false;
        if (source === "nasa-viirs") return country.coverage.firms;
        if (source === "sentinel-2") return country.coverage.sentinel;
        if (source === "meteosat-frp") return country.coverage.meteosat;
        // Aircraft and viewport-specific EFFIS perimeters have their own timers.
        return false;
      })
      .map(([, minutes]) =>
        window.setInterval(() => void loadDashboard(true), minutes * 60_000),
      );
    return () => timers.forEach((timer) => window.clearInterval(timer));
  }, [
    country.coverage.firms,
    country.coverage.meteosat,
    country.coverage.sentinel,
    loadDashboard,
    preferencesLoaded,
    refreshPreferences,
  ]);

  const aircraftRefreshMinutes = refreshPreferences["adsb-aircraft"];
  useEffect(() => {
    if (
      !preferencesLoaded ||
      !country.coverage.aircraft ||
      aircraftRefreshMinutes <= 0
    ) {
      return;
    }
    const timer = window.setInterval(
      () => void refreshAircraft(),
      aircraftRefreshMinutes * 60_000,
    );
    return () => window.clearInterval(timer);
  }, [
    preferencesLoaded,
    aircraftRefreshMinutes,
    country.coverage.aircraft,
    refreshAircraft,
  ]);

  const imageryMoments = useMemo(
    () => collectImageryMoments(data, timelineMode),
    [data, timelineMode],
  );
  const effectiveSelectedTime =
    selectedTime &&
    imageryMoments.some((moment) => moment.acquiredAt === selectedTime)
      ? selectedTime
      : imageryMoments.at(-1)?.acquiredAt ?? null;

  useEffect(() => {
    if (!isPlaying || imageryMoments.length < 2) return;
    const timer = window.setInterval(() => {
      const currentIndex = imageryMoments.findIndex(
        (moment) => moment.acquiredAt === effectiveSelectedTime,
      );
      const nextIndex =
        currentIndex < 0 || currentIndex >= imageryMoments.length - 1
          ? 0
          : currentIndex + 1;
      setSelectedTime(imageryMoments[nextIndex].acquiredAt);
    }, 900);
    return () => window.clearInterval(timer);
  }, [effectiveSelectedTime, imageryMoments, isPlaying]);

  const visibleAlerts = useMemo(() => {
    const targetTime = new Date(
      effectiveSelectedTime ?? data.period.end,
    ).getTime();
    const startTime =
      alertWindowMode === "last24h"
        ? targetTime - 24 * 60 * 60 * 1_000
        : new Date(data.period.start).getTime();
    return data.alerts.filter((alert) => {
      const acquiredAt = new Date(alert.acquiredAt).getTime();
      return acquiredAt >= startTime && acquiredAt <= targetTime;
    });
  }, [alertWindowMode, data, effectiveSelectedTime]);

  const selectedAlert =
    data.alerts.find((alert) => alert.id === selectedId) ?? null;
  const selectedAircraft =
    aircraftData?.aircraft.find((aircraft) => aircraft.id === selectedAircraftId) ??
    null;

  const toggleLayer = (layer: MapLayer) => {
    if (layer.disabled) return;
    setVisibleLayers((current) => {
      const next = new Set(current);
      if (next.has(layer.id)) next.delete(layer.id);
      else next.add(layer.id);
      return next;
    });
  };

  const selectAlert = (alert: FireAlert) => {
    setSelectedId(alert.id);
    setAlertCardOpen(true);
    setAircraftCardOpen(false);
    setNotificationsOpen(false);
    setHistory((current) => {
      if (!current) return current;
      const unread = new Set(current.unread);
      unread.delete(alert.id);
      return { ...current, unread };
    });
  };

  const selectAircraft = (aircraft: LiveAircraft) => {
    setSelectedAircraftId(aircraft.id);
    setAircraftCardOpen(true);
    setAlertCardOpen(false);
    setNotificationsOpen(false);
  };

  const changeObservationDays = (nextDays: DashboardRange) => {
    if (nextDays === days) return;
    setHistory(null);
    setSelectedId(null);
    setAlertCardOpen(false);
    setNotificationsOpen(false);
    setError(false);
    setIsPlaying(false);
    setSelectedTime(null);
    setData(buildUnavailablePayload(nextDays, country));
    setLoading(true);
    setDays(nextDays);
  };

  const changeTimelineMode = (mode: TimelineMode) => {
    setIsPlaying(false);
    timelineModeRef.current = mode;
    setTimelineMode(mode);
    const nextMoments = collectImageryMoments(data, mode);
    setSelectedTime(nextMoments.at(-1)?.acquiredAt ?? null);
    if (mode !== "sentinel") return;

    setVisibleLayers((current) => {
      const next = new Set(current);
      next.add("sentinel-2-natural");
      next.add("nasa-viirs");
      next.delete("sentinel-2-swir");
      next.delete("meteosat-frp");
      return next;
    });
    setOpacities((current) => ({
      ...current,
      "sentinel-2-natural": 0.96,
    }));
  };

  const inspectAlertInSentinel = (alert: FireAlert) => {
    setSelectedId(alert.id);
    changeTimelineMode("sentinel");
    setFocusZoom(14);
    setCenterRequest((value) => value + 1);
  };

  const feedNotice = loading || isDataPending
    ? translate(language, "stateInitializing")
    : error || data.alertFeed.state === "error"
      ? translate(language, "feedUnavailable")
      : data.alertFeed.state === "missing"
        ? translate(language, "feedNotConfigured")
        : null;

  const coverage = data.alertFeed.coverage;
  const coverageNotice = !feedNotice && coverage && coverage.available < coverage.total
    ? translate(language, "partialCoverage", coverage)
    : null;
  const alertCount = translate(language, visibleAlerts.length === 1 ? "oneHotspot" : "hotspots", {
    count: visibleAlerts.length.toLocaleString(LANGUAGE_TAGS[language]),
  });

  const initializingSources = new Set<string>();
  if (loading || isDataPending) {
    initializingSources.add("sentinel-2");
    initializingSources.add("nasa-viirs");
    initializingSources.add("effis-burned-history");
    initializingSources.add("meteosat-frp");
  }
  if (aircraftLoading) initializingSources.add("adsb-aircraft");

  return (
    <main className="fullscreen-map-app">
      <header className="fullscreen-header">
        <div className="fullscreen-brand">
          <Flame fill="currentColor" aria-hidden="true" />
          <strong>FIRE MAP</strong>
        </div>
        <ServiceStrip
          sources={data.sources.map((source): SourceStatus => {
            if (source.id === "effis-burned-history" && effisError) return { ...source, state: "error" };
            if (source.id === "adsb-aircraft") {
              if (aircraftError) return { ...source, state: "error" };
              return aircraftData?.source ?? source;
            }
            if (source.id === "nasa-viirs") {
              return { ...source, state: error ? "error" : data.alertFeed.state };
            }
            return source;
          })}
          initializingSources={initializingSources}
          coverageNotice={coverageNotice}
          language={language}
        />
        <div className="fullscreen-header-actions">
          <button
            className="header-text-button"
            onClick={() => {
              setHowToOpen((open) => !open);
              setSettingsOpen(false);
            }}
            aria-label={translate(language, "howTo")}
            aria-haspopup="dialog"
            aria-expanded={howToOpen}
          >
            <BookOpen size={17} />
            <span>{translate(language, "howTo")}</span>
          </button>
          <button
            className="header-text-button"
            onClick={() => {
              setSettingsOpen((open) => !open);
              setHowToOpen(false);
            }}
            aria-label={translate(language, "settings")}
            aria-haspopup="dialog"
            aria-expanded={settingsOpen}
          >
            <Settings2 size={17} />
            <span>{translate(language, "settings")}</span>
          </button>
          <button
            className="header-refresh-button"
            onClick={() => void refreshDashboard()}
            disabled={loading}
            aria-label={translate(language, "refreshData")}
          >
            <RefreshCw className={loading ? "spin" : ""} size={17} />
          </button>
          <NotificationDropdown
            alerts={data.alerts}
            feedNotice={feedNotice ?? coverageNotice}
            unreadIds={unreadAlertIds}
            open={notificationsOpen}
            onToggle={() => setNotificationsOpen((open) => !open)}
            onSelect={selectAlert}
            onMarkAllRead={() => setHistory((current) => current && { ...current, unread: new Set<string>() })}
            language={language}
          />
        </div>
      </header>

      <section className="fullscreen-map-stage">
        <FireMap
          data={data}
          alerts={visibleAlerts}
          aircraft={aircraftData?.aircraft ?? []}
          selectedAlert={alertCardOpen ? selectedAlert : null}
          selectedAircraft={aircraftCardOpen ? selectedAircraft : null}
          onAlertSelect={selectAlert}
          onAircraftSelect={selectAircraft}
          visibleLayers={visibleLayers}
          hideViirsRaster={timelineMode === "sentinel"}
          layerRefresh={layerRefresh}
          effisRefreshMinutes={refreshPreferences["effis-burned-history"]}
          onWindError={setWindError}
          onEffisError={setEffisError}
          opacities={opacities}
          centerRequest={centerRequest}
          focusZoom={focusZoom}
          selectedTime={effectiveSelectedTime}
          language={language}
        />

        {error || effisError || windError ? (
          <div className="data-load-error" role="alert">
            <span>
              {error
                ? translate(language, "loadErrorTitle")
                : [effisError && "EFFIS", windError && translate(language, "windAt10m"),
                    translate(language, "unavailable")].filter(Boolean).join(" · ")}
            </span>
            <button onClick={() => error ? refreshDashboard() : setLayerRefresh((current) => current + 1)}>
              {translate(language, "retry")}
            </button>
          </div>
        ) : null}

        <div className="map-region-chip">
          <MapIcon size={15} />
          {getCountryName(data.region.code, language)}
        </div>

        <button
          className={`floating-layers-trigger ${layersOpen ? "is-active" : ""}`}
          onClick={() => setLayersOpen((open) => !open)}
          aria-expanded={layersOpen}
        >
          <Layers3 size={17} /> {translate(language, "layers")}
        </button>

        {layersOpen ? (
          <LayerPanel
            layers={data.layers.filter((layer) => layer.kind !== "base")}
            visibleLayers={visibleLayers}
            opacities={opacities}
            onToggle={toggleLayer}
            onOpacity={(id, opacity) =>
              setOpacities((current) => ({ ...current, [id]: opacity }))
            }
            onClose={() => setLayersOpen(false)}
            language={language}
          />
        ) : null}

        {alertCardOpen && selectedAlert ? (
          <SelectedAlertCard
            alert={selectedAlert}
            onClose={() => setAlertCardOpen(false)}
            onCenter={() => {
              setFocusZoom(13);
              setCenterRequest((value) => value + 1);
            }}
            onInspectSentinel={() => inspectAlertInSentinel(selectedAlert)}
            language={language}
          />
        ) : null}

        {aircraftCardOpen && selectedAircraft ? (
          <AircraftCard
            aircraft={selectedAircraft}
            onClose={() => setAircraftCardOpen(false)}
            onCenter={() => {
              setFocusZoom(11);
              setCenterRequest((value) => value + 1);
            }}
            language={language}
          />
        ) : null}

        <div className="map-time-controls">
          <div
            className="floating-window-control"
            aria-label={translate(language, "alertWindow")}
          >
            <button
              className={alertWindowMode === "cumulative" ? "is-active" : ""}
              onClick={() => setAlertWindowMode("cumulative")}
              aria-pressed={alertWindowMode === "cumulative"}
            >
              {translate(language, "cumulative")}
            </button>
            <button
              className={alertWindowMode === "last24h" ? "is-active" : ""}
              onClick={() => setAlertWindowMode("last24h")}
              aria-pressed={alertWindowMode === "last24h"}
            >
              24 h
            </button>
            <span role="status" className={feedNotice || coverageNotice ? "feed-notice" : undefined}>
              {feedNotice ?? (coverageNotice ? `${alertCount} · ${coverageNotice}` : alertCount)}
            </span>
          </div>

          <FloatingTimeline
            days={days}
            onDaysChange={changeObservationDays}
            moments={imageryMoments}
            selectedTime={effectiveSelectedTime}
            onTimeChange={setSelectedTime}
            isPlaying={isPlaying}
            onPlayingChange={setIsPlaying}
            mode={timelineMode}
            onModeChange={changeTimelineMode}
            language={language}
          />
        </div>

        <div className="live-map-notice">
          <ShieldCheck size={13} />
          {translate(language, "realDataWarning")}
        </div>

        {settingsOpen ? (
          <SettingsPanel
            language={language}
            countryCode={countryCode}
            observationDays={days}
            refreshPreferences={refreshPreferences}
            onLanguageChange={setLanguage}
            onCountryChange={(nextCountry) => {
              if (nextCountry === countryCode) return;
              setHistory(null);
              setSelectedId(null);
              setSelectedAircraftId(null);
              setAlertCardOpen(false);
              setAircraftCardOpen(false);
              setAircraftData(null);
              setError(false);
              setAircraftError(false);
              setNotificationsOpen(false);
              setSelectedTime(null);
              setIsPlaying(false);
              const nextInitialData = buildUnavailablePayload(
                days,
                getCountry(nextCountry),
              );
              setData(nextInitialData);
              setVisibleLayers(
                new Set(
                  nextInitialData.layers
                    .filter(
                      (layer) => layer.defaultVisible && !layer.disabled,
                    )
                    .map((layer) => layer.id),
                ),
              );
              setOpacities(
                Object.fromEntries(
                  nextInitialData.layers.map((layer) => [
                    layer.id,
                    layer.defaultOpacity,
                  ]),
                ),
              );
              setLoading(true);
              setAircraftLoading(getCountry(nextCountry).coverage.aircraft);
              setCountryCode(nextCountry);
            }}
            onObservationDaysChange={changeObservationDays}
            onRefreshChange={(source, minutes) =>
              setRefreshPreferences((current) => ({
                ...current,
                [source]: minutes,
              }))
            }
            onClose={() => setSettingsOpen(false)}
          />
        ) : null}

        {howToOpen ? (
          <HowToPanel
            language={language}
            onClose={() => setHowToOpen(false)}
          />
        ) : null}

        <span className="sr-only" aria-live="polite">
          {feedNotice ?? (unreadAlertIds.size
            ? translate(
                language,
                unreadAlertIds.size === 1
                  ? "newDetection"
                  : "newDetectionsCount",
                { count: unreadAlertIds.size },
              )
            : coverageNotice ?? translate(language, "noNewDetection"))}
        </span>
      </section>
    </main>
  );
}
