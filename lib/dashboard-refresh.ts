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
  private readonly timeoutMs: number;

  constructor(timeoutMs = 30_000) {
    this.timeoutMs = timeoutMs;
  }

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
    // Fetch normally aborts, but body decoders and custom sources may ignore
    // the signal. Release the scheduler even if the original promise stays pending.
    let timedOut = false;
    const cancelled = new Promise<never>((_, reject) => {
      current.signal.addEventListener("abort", () => reject(current.signal.reason), { once: true });
    });
    const timer = setTimeout(() => {
      timedOut = true;
      current.abort();
    }, this.timeoutMs);
    try {
      const result = await Promise.race([load(current.signal), cancelled]);
      if (!current.signal.aborted) callbacks.apply(result);
    } catch {
      if (this.active === current && (timedOut || !current.signal.aborted)) callbacks.failed();
    } finally {
      clearTimeout(timer);
      if (this.active === current) {
        this.active = undefined;
        callbacks.settled();
      }
    }
  }
}

function validTime(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(value) ||
      !Number.isFinite(Date.parse(value))) return false;
  const day = value.slice(0, 10);
  return new Date(day).toISOString().slice(0, 10) === day;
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
  const coverage = data?.alertFeed?.coverage;
  if (
    (coverage !== undefined && (
      !coverage || !Number.isSafeInteger(coverage.available) || !Number.isSafeInteger(coverage.total) ||
      coverage.total < 1 || coverage.available < 0 || coverage.available > coverage.total ||
      (coverage.available > 0) !== (data.alertFeed.state === "ready")
    )) ||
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

  // A missing thermal reading is not a zero or a reason to drop a valid
  // detection. Map tooltips and detail cards expect a number or null.
  const validPower = (value: unknown) =>
    value === null || (typeof value === "number" && Number.isFinite(value) && value >= 0);
  if (data.alerts.every(alert => validPower(alert.fireRadiativePower))) return data;
  return {
    ...data,
    alerts: data.alerts.map(alert => validPower(alert.fireRadiativePower)
      ? alert
      : { ...alert, fireRadiativePower: null }),
  };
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

export interface DetectionHistory {
  seen: ReadonlyMap<string, number> | null;
  unread: Set<string>;
  hidden: Set<string>;
}

// Hide unread detections from missing catalogues without marking them read.
// Restoring a catalogue must not turn old, read detections into new ones.
export function nextDetectionHistory(
  previous: DetectionHistory | null,
  payload: DashboardPayload,
): DetectionHistory {
  const unread = new Set<string>();
  const hidden = new Set([...(previous?.unread ?? []), ...(previous?.hidden ?? [])]);
  if (payload.alertFeed.state !== "ready") {
    return { seen: previous?.seen ?? null, unread, hidden };
  }

  const seen = new Map<string, number>();
  for (const alert of payload.alerts) {
    if (seen.has(alert.id)) continue;
    seen.set(alert.id, Date.parse(alert.acquiredAt));
    const isNew = previous?.seen ? !previous.seen.has(alert.id) : unread.size < 3;
    if (hidden.delete(alert.id) || isNew) unread.add(alert.id);
  }

  const { coverage } = payload.alertFeed;
  if (previous?.seen && coverage && coverage.available < coverage.total) {
    const start = Date.parse(payload.period.start);
    for (const [id, time] of previous.seen) {
      if (time >= start && !seen.has(id)) seen.set(id, time);
    }
    for (const id of hidden) if (!seen.has(id)) hidden.delete(id);
  } else {
    hidden.clear();
  }
  return { seen, unread, hidden };
}
