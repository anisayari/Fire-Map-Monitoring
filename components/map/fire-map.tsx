"use client";

import L from "leaflet";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import {
  CircleMarker,
  MapContainer,
  Marker,
  Polygon,
  Polyline,
  TileLayer,
  Tooltip,
  WMSTileLayer,
  useMap,
  useMapEvents,
} from "react-leaflet";
import type {
  BurnedArea,
  DashboardPayload,
  FireAlert,
  FirmsSensorId,
  LiveAircraft,
  LayerFrame,
  MapLayer,
  WindPoint,
} from "@/lib/types";
import type { AppLanguage, CountryCode } from "@/lib/countries";
import { getCountryName } from "@/lib/countries";
import {
  formatAlertLocation,
  LANGUAGE_TAGS,
  translate,
  translateConfidence,
} from "@/lib/i18n";
import { checkBurnedAreas, checkWind, clipBounds, type Bbox } from "@/lib/map-layers";
import { RefreshRequest } from "@/lib/dashboard-refresh";
import { buildBurnedAreaTimeline } from "@/lib/progressive-burned-area";

const FIRMS_LAYER_BY_SENSOR: Record<FirmsSensorId, string> = {
  VIIRS_NOAA20_NRT: "firms-noaa20",
  VIIRS_NOAA21_NRT: "firms-noaa21",
  VIIRS_SNPP_NRT: "firms-snpp",
  MODIS_NRT: "firms-modis",
};

function isAlertLayerVisible(
  alert: FireAlert,
  visibleLayers: Set<string>,
): boolean {
  if (!alert.sensorId) return true;
  return visibleLayers.has(FIRMS_LAYER_BY_SENSOR[alert.sensorId]);
}

function clamp(value: number, minimum = 0, maximum = 1): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function mixColor(
  start: [number, number, number],
  end: [number, number, number],
  amount: number,
): string {
  const values = start.map((value, index) =>
    Math.round(value + (end[index] - value) * amount),
  );
  return `rgb(${values.join(" ")})`;
}

function fireVisual(alert: FireAlert, selectedTime: string | null) {
  const targetTime = new Date(selectedTime ?? Date.now()).getTime();
  const acquiredTime = new Date(alert.acquiredAt).getTime();
  const ageHours = Math.max(0, (targetTime - acquiredTime) / 3_600_000);
  const recency = Math.exp(-ageHours / 72);
  const confidence =
    alert.confidence === "élevée"
      ? 1
      : alert.confidence === "nominale"
        ? 0.62
        : 0.28;
  const frp = clamp(
    Math.log1p(Math.max(0, alert.fireRadiativePower ?? 0)) / Math.log1p(400),
  );
  const importance = 0.75 * frp + 0.25 * confidence;
  const heat = clamp(
    0.64 * recency + 0.26 * importance + 0.18 * recency * importance,
  );
  const fill =
    heat < 0.5
      ? mixColor([55, 35, 29], [185, 57, 30], heat * 2)
      : mixColor([185, 57, 30], [255, 39, 18], (heat - 0.5) * 2);

  return {
    ageHours,
    heat,
    importance,
    fill,
    stroke: heat > 0.72 ? "#ffd2c2" : mixColor([89, 66, 55], [255, 157, 119], heat),
    radius:
      2.4 +
      importance * 3.4 +
      recency * 1.4 +
      (alert.sensorId === "MODIS_NRT" ? 0.7 : 0),
  };
}

function formatAge(ageHours: number, language: AppLanguage): string {
  if (ageHours < 1) return translate(language, "lessThanHour");
  if (ageHours < 24) {
    return translate(language, "hoursAgo", { count: Math.round(ageHours) });
  }
  return translate(language, "daysAgo", {
    count: Math.round(ageHours / 24),
  });
}

function buildFireIcon(
  alert: FireAlert,
  selected: boolean,
  selectedTime: string | null,
) {
  const visual = fireVisual(alert, selectedTime);
  return L.divIcon({
    className: "fire-marker-shell",
    html: `
      <span class="fire-marker ${selected ? "is-selected" : ""}" style="--fire-color:${visual.fill};--fire-glow:${visual.fill}">
        <span class="fire-marker-core">▲</span>
      </span>
    `,
    iconSize: selected ? [50, 50] : [34, 34],
    iconAnchor: selected ? [25, 25] : [17, 17],
  });
}

function aircraftIsVisible(
  aircraft: LiveAircraft,
  visibleLayers: Set<string>,
): boolean {
  return (
    (aircraft.isFirefighting &&
      visibleLayers.has("aircraft-firefighting")) ||
    (aircraft.isHelicopter &&
      visibleLayers.has("aircraft-helicopters")) ||
    (aircraft.isCivil && visibleLayers.has("aircraft-civil"))
  );
}

function aircraftColor(aircraft: LiveAircraft): string {
  if (aircraft.isFirefighting) return "#ff5a2a";
  if (aircraft.isHelicopter) return "#20d5d2";
  return "#dceaff";
}

function aircraftCategoryLabel(
  aircraft: LiveAircraft,
  language: AppLanguage,
): string {
  if (aircraft.isFirefighting) {
    return translate(language, "aircraftFirefighting");
  }
  if (aircraft.isHelicopter) return translate(language, "helicopters");
  return translate(language, "civilAircraft");
}

function buildAircraftIcon(aircraft: LiveAircraft, selected = false) {
  const color = aircraftColor(aircraft);
  const rotation = aircraft.trackDegrees ?? 0;
  const symbol = aircraft.isHelicopter
    ? `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8h18M12 3v9"/><ellipse cx="12" cy="14" rx="3.2" ry="5"/><path d="M12 19v2m-4 0h8"/></svg>`
    : `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 16v-2l-8-5V3.5C13 2.67 12.33 2 11.5 2S10 2.67 10 3.5V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5z"/></svg>`;
  return L.divIcon({
    className: "aircraft-marker-shell",
    html: `<span class="aircraft-marker ${selected ? "is-selected" : "is-compact"} ${aircraft.isFirefighting ? "is-firefighting" : aircraft.isHelicopter ? "is-helicopter" : "is-civil"}" style="--aircraft-color:${color};--aircraft-track:${rotation}deg">${symbol}</span>`,
    iconSize: selected ? [38, 38] : [28, 28],
    iconAnchor: selected ? [19, 19] : [14, 14],
  });
}

function buildWindIcon(point: WindPoint, opacity: number) {
  const towardDegrees = (point.directionDegrees + 180) % 360;
  const intensity = clamp(point.speedKmh / 55, 0.25, 1);
  const length = 16 + intensity * 18;
  const duration = 1.6 - intensity * 0.7;
  return L.divIcon({
    className: "wind-marker-shell",
    html: `<span class="wind-vector" style="--wind-direction:${towardDegrees}deg;--wind-opacity:${opacity};--wind-length:${length}px;--wind-duration:${duration}s"><i></i></span>`,
    iconSize: [36, 20],
    iconAnchor: [18, 10],
  });
}

type LayerQuery<T> = {
  key: string;
  load: (signal: AbortSignal) => Promise<T[]>;
};

// Leaflet dispatches both zoomend and moveend for a single zoom. Coalesce
// those events, but invalidate pending work even when leaving layer coverage.
function useViewportLayer<T>(
  query: () => LayerQuery<T> | null,
  onError: (failed: boolean) => void,
  minutes: number,
) {
  const [values, setValues] = useState<T[]>([]);
  const [request] = useState(() => new RefreshRequest());
  const lastKey = useRef("");

  const update = useCallback((force = false) => {
    const next = query();
    if (!next) {
      request.cancel();
      lastKey.current = "";
      setValues([]);
      onError(false);
      return;
    }
    const moved = next.key !== lastKey.current;
    if (!moved && !force) return;
    if (moved) setValues([]);
    lastKey.current = next.key;
    onError(false);
    void request.run(next.load, {
      apply: setValues,
      failed: () => {
        lastKey.current = "";
        setValues([]);
        onError(true);
      },
      settled: () => {},
    }, true);
  }, [onError, query, request]);

  useMapEvents({ moveend: () => update(), zoomend: () => update() });

  useEffect(() => {
    const timer = window.setTimeout(() => update(), 0);
    return () => window.clearTimeout(timer);
  }, [update]);

  // A new timeline frame must not postpone the periodic refresh.
  const refresh = useEffectEvent(() => update(true));
  useEffect(() => {
    if (minutes <= 0) return;
    const timer = window.setInterval(() => refresh(), minutes * 60_000);
    return () => window.clearInterval(timer);
  }, [minutes]);

  useEffect(() => () => {
    request.cancel();
    lastKey.current = "";
    onError(false);
  }, [onError, request]);

  return values;
}

function visibleBounds(map: L.Map, country: Bbox, padding = 0) {
  const bounds = map.getBounds().pad(padding);
  return clipBounds([
    bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth(),
  ], country);
}

function EffisBurnedAreaLayer({
  refreshMinutes,
  onError,
  opacity,
  selectedTime,
  periodStart,
  alerts,
  countryCode,
  countryBbox,
  language,
}: {
  onError: (failed: boolean) => void;
  refreshMinutes: number;
  opacity: number;
  selectedTime: string | null;
  periodStart: string;
  alerts: FireAlert[];
  countryCode: CountryCode;
  countryBbox: [number, number, number, number];
  language: AppLanguage;
}) {
  const map = useMap();
  const query = useCallback((): LayerQuery<BurnedArea> | null => {
    if (map.getZoom() < 9) return null;
    const bbox = visibleBounds(map, countryBbox, 0.08);
    if (!bbox) return null;
    const day = (selectedTime ?? new Date().toISOString()).slice(0, 10);
    const params = new URLSearchParams({
      bbox: bbox.join(","),
      since: periodStart,
      until: day + "T23:59:59.999Z",
      country: countryCode,
    });
    return {
      key: [countryCode, ...bbox.map((v) => v.toFixed(5)), periodStart.slice(0, 10), day].join(":"),
      async load(signal) {
        const response = await fetch("/api/effis?" + params, { cache: "no-store", signal });
        if (!response.ok) throw new Error("EFFIS " + response.status);
        return checkBurnedAreas(await response.json(), countryCode);
      },
    };
  }, [countryBbox, countryCode, map, periodStart, selectedTime]);
  const areas = useViewportLayer(query, onError, refreshMinutes);

  const displayedAreas = useMemo(
    () => buildBurnedAreaTimeline(areas, alerts, selectedTime),
    [alerts, areas, selectedTime],
  );

  return (
    <>
      {displayedAreas.map(({ area, polygons, state, detectionCount }) => (
        <Polygon
          key={`${area.id}-${state}`}
          positions={
            polygons.length === 1
              ? polygons[0]
              : polygons.map((ring) => [ring])
          }
          pathOptions={{
            color: state === "progressive" ? "#4d3328" : "#8f725f",
            weight: state === "progressive" ? 0 : 1.4,
            opacity:
              state === "progressive" ? 0 : Math.min(1, opacity + 0.2),
            fillColor: state === "progressive" ? "#080706" : "#090807",
            fillRule: state === "progressive" ? "nonzero" : "evenodd",
            fillOpacity:
              state === "progressive" ? Math.min(0.82, opacity + 0.12) : opacity,
          }}
        >
          <Tooltip direction="top" sticky>
            <strong>
              {translate(
                language,
                state === "progressive"
                  ? "progressiveBurnArea"
                  : "historicalFire",
              )}
            </strong>
            <br />
            {[area.commune, area.province].filter(Boolean).join(" · ") ||
              getCountryName(countryCode, language)}
            <br />
            {state === "progressive" ? (
              <>
                {selectedTime
                  ? new Intl.DateTimeFormat(LANGUAGE_TAGS[language], {
                      day: "2-digit",
                      month: "long",
                      year: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    }).format(new Date(selectedTime))
                  : ""}
                <br />
                {translate(language, "cumulativeThermalDetections", {
                  count: detectionCount.toLocaleString(
                    LANGUAGE_TAGS[language],
                  ),
                })}
                <br />
                {area.finalAt && area.areaHectares !== null
                  ? translate(language, "effisReferencePerimeter", {
                      area: area.areaHectares.toLocaleString(
                        LANGUAGE_TAGS[language],
                      ),
                      date: new Intl.DateTimeFormat(LANGUAGE_TAGS[language], {
                        day: "2-digit",
                        month: "long",
                        year: "numeric",
                      }).format(new Date(area.finalAt)),
                    })
                  : translate(language, "effisReferenceUpdating")}
              </>
            ) : (
              <>
                {new Intl.DateTimeFormat(LANGUAGE_TAGS[language], {
                  day: "2-digit",
                  month: "long",
                  year: "numeric",
                }).format(new Date(area.firedAt))}
                {area.areaHectares !== null
                  ? ` · ${area.areaHectares.toLocaleString(
                      LANGUAGE_TAGS[language],
                    )} ha`
                  : ""}
                <br />
                {translate(language, "contourPoints", {
                  count: area.boundaryPointCount.toLocaleString(
                    LANGUAGE_TAGS[language],
                  ),
                })}
              </>
            )}
          </Tooltip>
        </Polygon>
      ))}
    </>
  );
}

const WIND_ATTRIBUTION =
  'Données météo © <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo</a>';

function WindVectorLayer({
  countryBbox,
  onError,
  opacity,
  countryCode,
  language,
}: {
  onError: (failed: boolean) => void;
  opacity: number;
  countryCode: CountryCode;
  countryBbox: Bbox;
  language: AppLanguage;
}) {
  const map = useMap();
  const query = useCallback((): LayerQuery<WindPoint> | null => {
    const bbox = visibleBounds(map, countryBbox);
    if (!bbox) return null;
    const params = new URLSearchParams({ country: countryCode, bbox: bbox.join(",") });
    return {
      key: [countryCode, ...bbox.map((v) => v.toFixed(5))].join(":"),
      async load(signal) {
        const response = await fetch("/api/wind?" + params, { cache: "no-store", signal });
        if (!response.ok) throw new Error("Wind API " + response.status);
        return checkWind(await response.json(), countryCode);
      },
    };
  }, [countryCode, countryBbox, map]);
  const points = useViewportLayer(query, onError, 5);

  useEffect(() => {
    map.attributionControl.addAttribution(WIND_ATTRIBUTION);
    return () => { map.attributionControl.removeAttribution(WIND_ATTRIBUTION); };
  }, [map]);

  return (
    <>
      {points.map((point) => (
        <Marker
          // Leaflet initializes the native title once per marker instance.
          key={[point.id, point.latitude, point.longitude, language, Math.round(point.speedKmh)].join(":")}
          position={[point.latitude, point.longitude]}
          icon={buildWindIcon(point, opacity)}
          zIndexOffset={200}
          title={`${translate(language, "windAt10m")} · ${Math.round(point.speedKmh)} km/h`}
        >
          <Tooltip direction="top" offset={[0, -8]}>
            <strong>{translate(language, "windAt10m")}</strong>
            <br />
            {translate(language, "windSpeed")} · {Math.round(point.speedKmh)} km/h
            {point.gustKmh !== null
              ? ` · ${translate(language, "windGusts")} ${Math.round(point.gustKmh)} km/h`
              : ""}
            <br />
            {translate(language, "windDirection")} · {Math.round(point.directionDegrees)}°
          </Tooltip>
        </Marker>
      ))}
    </>
  );
}

function CameraController({
  selectedAlert,
  selectedAircraft,
  centerRequest,
  focusZoom,
}: {
  selectedAlert: FireAlert | null;
  selectedAircraft: LiveAircraft | null;
  centerRequest: number;
  focusZoom: number;
}) {
  const map = useMap();
  const handledCenterRequest = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => map.invalidateSize(), 120);
    return () => window.clearTimeout(timer);
  }, [map]);

  useEffect(() => {
    if (
      (!selectedAlert && !selectedAircraft) ||
      centerRequest === 0 ||
      centerRequest === handledCenterRequest.current
    ) {
      return;
    }
    handledCenterRequest.current = centerRequest;
    const target = selectedAircraft ?? selectedAlert;
    if (!target) return;
    map.flyTo(
      [target.latitude, target.longitude],
      Math.max(map.getZoom(), focusZoom),
      { duration: 0.8 },
    );
  }, [centerRequest, focusZoom, map, selectedAircraft, selectedAlert]);

  return null;
}

export function FireMap({
  data,
  alerts,
  aircraft,
  selectedAlert,
  selectedAircraft,
  onAlertSelect,
  onAircraftSelect,
  visibleLayers,
  hideViirsRaster,
  layerRefresh,
  effisRefreshMinutes,
  onEffisError,
  onWindError,
  opacities,
  centerRequest,
  focusZoom,
  selectedTime,
  language,
}: {
  data: DashboardPayload;
  alerts: FireAlert[];
  aircraft: LiveAircraft[];
  selectedAlert: FireAlert | null;
  selectedAircraft: LiveAircraft | null;
  onAlertSelect: (alert: FireAlert) => void;
  onAircraftSelect: (aircraft: LiveAircraft) => void;
  visibleLayers: Set<string>;
  hideViirsRaster: boolean;
  layerRefresh: number;
  effisRefreshMinutes: number;
  onEffisError: (failed: boolean) => void;
  onWindError: (failed: boolean) => void;
  opacities: Record<string, number>;
  centerRequest: number;
  focusZoom: number;
  selectedTime: string | null;
  language: AppLanguage;
}) {
  const baseLayer = data.layers.find((layer) => layer.kind === "base");
  const overlays = useMemo(
    () =>
      data.layers
        .filter(
          (layer) =>
            layer.kind !== "base" &&
            !(hideViirsRaster && layer.kind === "viirs") &&
            (layer.tileUrl || layer.wms) &&
            !layer.disabled &&
            visibleLayers.has(layer.id),
        )
        .map((layer) => ({
          layer,
          frame: resolveFrameAtTime(layer, selectedTime),
        }))
        .filter(({ layer, frame }) => !layer.frames?.length || frame),
    [data.layers, hideViirsRaster, selectedTime, visibleLayers],
  );
  const zoneOpacity = opacities["effis-burned-history"] ?? 0.66;
  const visibleAircraft = useMemo(
    () => aircraft.filter((item) => aircraftIsVisible(item, visibleLayers)),
    [aircraft, visibleLayers],
  );

  return (
    <MapContainer
      key={data.region.code}
      center={data.region.center}
      zoom={data.region.zoom}
      minZoom={Math.max(3, data.region.zoom - 3)}
      maxZoom={16}
      preferCanvas
      zoomControl
      attributionControl
      className="fire-map"
    >
      {baseLayer?.tileUrl ? (
        <TileLayer
          url={baseLayer.tileUrl}
          attribution={baseLayer.attribution ?? ""}
          opacity={opacities[baseLayer.id] ?? baseLayer.defaultOpacity}
        />
      ) : null}
      <TileLayer
        url="https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}"
        attribution=""
        opacity={0.7}
      />
      {overlays.map(({ layer, frame }) => (
        layer.wms ? (
          <WMSTileLayer
            key={`${layer.id}-${frame?.id ?? "latest"}`}
            url={
              frame?.wmsTime || layer.wms.time
                ? `${layer.wms.url}&time=${encodeURIComponent(frame?.wmsTime ?? layer.wms.time ?? "")}`
                : layer.wms.url
            }
            layers={layer.wms.layers}
            format={layer.wms.format}
            transparent={layer.wms.transparent}
            version={layer.wms.version}
            styles={layer.wms.styles}
            opacity={opacities[layer.id] ?? layer.defaultOpacity}
            attribution={layer.attribution ?? "EUMETSAT · LSA SAF"}
          />
        ) : (
          <TileLayer
            key={`${layer.id}-${frame?.id ?? "latest"}`}
            url={(frame?.tileUrl ?? layer.tileUrl) as string}
            opacity={opacities[layer.id] ?? layer.defaultOpacity}
            attribution={layer.attribution ?? ""}
          />
        )
      ))}
      {visibleLayers.has("wind-10m") && (
        <WindVectorLayer
          key={"wind-" + layerRefresh}
          onError={onWindError}
          opacity={opacities["wind-10m"] ?? 0.78}
          countryCode={data.region.code}
          countryBbox={data.region.bbox}
          language={language}
        />
      )}
      {visibleLayers.has("effis-burned-history") && (
        <EffisBurnedAreaLayer
          key={"effis-" + layerRefresh}
          refreshMinutes={effisRefreshMinutes}
          onError={onEffisError}
          opacity={zoneOpacity}
          selectedTime={selectedTime}
          periodStart={data.period.start}
          alerts={data.alerts}
          countryCode={data.region.code}
          countryBbox={data.region.bbox}
          language={language}
        />
      )}
      {alerts
        .filter((alert) => isAlertLayerVisible(alert, visibleLayers))
        .filter((alert) => alert.id !== selectedAlert?.id)
        .map((alert) => {
          const visual = fireVisual(alert, selectedTime);
          return (
              <CircleMarker
                key={alert.id}
                center={[alert.latitude, alert.longitude]}
                radius={visual.radius}
                pathOptions={{
                  color: visual.stroke,
                  weight: visual.heat > 0.72 ? 1.5 : 0.8,
                  opacity: 0.94,
                  fillColor: visual.fill,
                  fillOpacity: 0.52 + visual.heat * 0.4,
                }}
                eventHandlers={{ click: () => onAlertSelect(alert) }}
              >
                <Tooltip direction="top" offset={[0, -8]}>
                  <strong>
                    {formatAlertLocation(
                      language,
                      alert.area,
                      alert.countryCode,
                    )}
                  </strong>
                  <br />
                  {alert.sensor ?? alert.source} ·{" "}
                  {formatAge(visual.ageHours, language)}
                  <br />
                  {alert.fireRadiativePower !== null
                    ? `${alert.fireRadiativePower.toFixed(1)} MW`
                    : translate(language, "noFrp")}{" "}
                  · {translate(language, "confidence").toLocaleLowerCase(
                    LANGUAGE_TAGS[language],
                  )}{" "}
                  {translateConfidence(language, alert.confidence)}
                </Tooltip>
              </CircleMarker>
          );
        })}
      {selectedAlert && isAlertLayerVisible(selectedAlert, visibleLayers) ? (
        <Marker
          position={[selectedAlert.latitude, selectedAlert.longitude]}
          icon={buildFireIcon(selectedAlert, true, selectedTime)}
          zIndexOffset={1000}
          eventHandlers={{ click: () => onAlertSelect(selectedAlert) }}
        >
          <Tooltip direction="top" offset={[0, -18]}>
            <strong>
              {formatAlertLocation(
                language,
                selectedAlert.area,
                selectedAlert.countryCode,
              )}
            </strong>
            <br />
            {selectedAlert.sensor ?? selectedAlert.source}
            {selectedAlert.fireRadiativePower !== null
              ? ` · ${selectedAlert.fireRadiativePower.toFixed(1)} MW`
              : ""}
          </Tooltip>
        </Marker>
      ) : null}
      {visibleAircraft
        .filter((item) => item.track.length > 1)
        .map((item) => (
          <Polyline
            key={`track-${item.id}`}
            positions={item.track.map((point) => [
              point.latitude,
              point.longitude,
            ])}
            pathOptions={{
              color: aircraftColor(item),
              weight: item.isFirefighting ? 2.8 : item.isHelicopter ? 2.2 : 1.35,
              opacity: item.isFirefighting ? 0.92 : 0.64,
              lineCap: "round",
              lineJoin: "round",
            }}
            className="aircraft-track-line"
          />
        ))}
      {visibleAircraft
        .filter((item) => item.id !== selectedAircraft?.id)
        .map((item) => {
          return (
            <Marker
              key={item.id}
              position={[item.latitude, item.longitude]}
              icon={buildAircraftIcon(item)}
              zIndexOffset={item.isFirefighting ? 1000 : 800}
              title={item.callsign ?? item.registration ?? item.hex}
              eventHandlers={{ click: () => onAircraftSelect(item) }}
            >
              <Tooltip direction="top" offset={[0, -14]}>
                <strong>
                  {item.callsign ?? item.registration ?? item.hex}
                </strong>
                <br />
                {aircraftCategoryLabel(item, language)}
                {item.typeCode ? ` · ${item.typeCode}` : ""}
                <br />
                {item.altitudeFeet !== null
                  ? `${Math.round(item.altitudeFeet).toLocaleString(
                      LANGUAGE_TAGS[language],
                    )} ft`
                  : translate(language, "unavailable")}
                {item.speedKnots !== null
                  ? ` · ${Math.round(item.speedKnots)} kt`
                  : ""}
              </Tooltip>
            </Marker>
          );
        })}
      {selectedAircraft &&
      aircraftIsVisible(selectedAircraft, visibleLayers) ? (
        <Marker
          position={[selectedAircraft.latitude, selectedAircraft.longitude]}
          icon={buildAircraftIcon(selectedAircraft, true)}
          zIndexOffset={1200}
          title={
            selectedAircraft.callsign ??
            selectedAircraft.registration ??
            selectedAircraft.hex
          }
          eventHandlers={{ click: () => onAircraftSelect(selectedAircraft) }}
        >
          <Tooltip direction="top" offset={[0, -18]}>
            <strong>
              {selectedAircraft.callsign ??
                selectedAircraft.registration ??
                selectedAircraft.hex}
            </strong>
            <br />
            {aircraftCategoryLabel(selectedAircraft, language)}
          </Tooltip>
        </Marker>
      ) : null}
      <CameraController
        selectedAlert={selectedAlert}
        selectedAircraft={selectedAircraft}
        centerRequest={centerRequest}
        focusZoom={focusZoom}
      />
    </MapContainer>
  );
}

function resolveFrameAtTime(
  layer: MapLayer,
  selectedTime: string | null,
): LayerFrame | null {
  if (!layer.frames?.length) return null;
  if (!selectedTime) return layer.frames.at(-1) ?? null;

  const target = new Date(selectedTime).getTime();
  let selected: LayerFrame | null = null;
  for (const frame of layer.frames) {
    if (new Date(frame.acquiredAt).getTime() <= target) {
      selected = frame;
    } else {
      break;
    }
  }
  return selected;
}
