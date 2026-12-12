import type { CountryCode } from "@/lib/countries";
import type { AircraftPayload, DashboardPayload, DashboardRange } from "@/lib/types";

export const DEFAULT_REFRESH_PREFERENCES = {
  "nasa-viirs": 10,
  "sentinel-2": 60,
  "meteosat-frp": 15,
  "effis-burned-history": 60,
  "adsb-aircraft": 0.5,
};

export type RefreshSourceId = keyof typeof DEFAULT_REFRESH_PREFERENCES;
export type RefreshPreferences = Record<RefreshSourceId, number>;

const refreshOptions = [0, 1, 5, 10, 15, 30, 60, 360, 720, 1_440];
const aircraftRefreshOptions = [0, 0.25, 0.5, 1, 5, 10, 15, 30, 60];

export function refreshOptionsFor(source: RefreshSourceId) {
  return source === "adsb-aircraft" ? aircraftRefreshOptions : refreshOptions;
}

// Only schedule intervals the settings form can produce. Invalid storage
// values such as "never" otherwise become a near-zero browser timer.
export function readRefreshPreferences(value: unknown): RefreshPreferences {
  const result = { ...DEFAULT_REFRESH_PREFERENCES };
  if (!value || typeof value !== "object") return result;
  for (const id of Object.keys(result) as RefreshSourceId[]) {
    const minutes = (value as Record<string, unknown>)[id];
    if (typeof minutes === "number" && refreshOptionsFor(id).includes(minutes)) {
      result[id] = minutes;
    }
  }
  return result;
}

// A foreground reload takes precedence over a timer. Cancellation must also
// prevent updates when a response was already being decoded or ignored abort.
export class RefreshRequest {
  private active?: AbortController;

  cancel() {
    this.active?.abort();
    this.active = undefined;
  }

  async run<T>(
    load: (signal: AbortSignal) => Promise<T>,
    callbacks: {
      apply: (data: T) => void;
      failed: () => void;
      settled: () => void;
    },
    replace = false,
  ) {
    if (this.active && !replace) return;
    this.cancel();
    const current = new AbortController();
    this.active = current;
    try {
      const result = await load(current.signal);
      if (!current.signal.aborted) callbacks.apply(result);
    } catch {
      if (!current.signal.aborted) callbacks.failed();
    } finally {
      if (this.active === current) {
        this.active = undefined;
        callbacks.settled();
      }
    }
  }
}

function validTime(value: unknown) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value) &&
    Number.isFinite(Date.parse(value));
}

function validPosition(latitude: number, longitude: number) {
  return Number.isFinite(latitude) && Math.abs(latitude) <= 90 &&
    Number.isFinite(longitude) && Math.abs(longitude) <= 180;
}

export function checkDashboard(
  data: DashboardPayload,
  country: CountryCode,
  days: DashboardRange,
) {
  if (
    data?.region?.code !== country || data.period?.range !== days ||
    !validTime(data.generatedAt) || !validTime(data.period.start) ||
    !validTime(data.period.end) || Date.parse(data.period.start) > Date.parse(data.period.end) ||
    !Array.isArray(data.region.center) || data.region.center.length !== 2 ||
    !validPosition(...data.region.center) || !Number.isFinite(data.region.zoom) ||
    !Array.isArray(data.region.bbox) || data.region.bbox.length !== 4 ||
    !data.region.bbox.every(Number.isFinite) ||
    !Array.isArray(data.sources) || data.sources.some((source) =>
      !source?.id || !["ready", "missing", "restricted", "error"].includes(source.state)
    ) || !Array.isArray(data.layers) ||
    !["ready", "missing", "error"].includes(data.alertFeed?.state) ||
    !Array.isArray(data.alerts) || data.alerts.some((alert) =>
      !alert?.id || alert.countryCode !== country || !validTime(alert.acquiredAt) ||
      !validPosition(alert.latitude, alert.longitude)
    ) || data.layers.some((layer) =>
      !layer?.id || !layer.kind || !Number.isFinite(layer.defaultOpacity) ||
      (layer.frames !== undefined &&
        (!Array.isArray(layer.frames) || layer.frames.some((frame) => !validTime(frame?.acquiredAt))))
    )
  ) throw new Error("Invalid dashboard response");
  return data;
}

export function checkAircraft(data: AircraftPayload, country: CountryCode) {
  if (
    data?.countryCode !== country || data.source?.id !== "adsb-aircraft" ||
    !["ready", "missing", "error"].includes(data.state) || data.source.state !== data.state ||
    !validTime(data.generatedAt) || !Array.isArray(data.aircraft) ||
    data.aircraft.some((plane) =>
      !plane?.id || !validPosition(plane.latitude, plane.longitude) ||
      !validTime(plane.updatedAt) || !Array.isArray(plane.track) ||
      plane.track.some((point) => !point || !validPosition(point.latitude, point.longitude))
    )
  ) throw new Error("Invalid aircraft response");
  return data;
}
