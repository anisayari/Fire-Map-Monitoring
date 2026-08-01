import type { BurnedArea, FireAlert } from "@/lib/types";

const EARTH_METERS_PER_DEGREE = 111_320;
const FOOTPRINT_SEGMENTS = 12;
const SNAP_METERS = 240;
const MAX_FOOTPRINTS_PER_AREA = 8_000;
const MAX_POINT_IN_POLYGON_VERTICES = 520;

interface PreparedArea {
  bounds: {
    west: number;
    south: number;
    east: number;
    north: number;
  };
  rings: Array<Array<[number, number]>>;
}

const preparedAreaCache = new WeakMap<BurnedArea, PreparedArea>();

export interface DisplayedBurnedArea {
  area: BurnedArea;
  polygons: Array<Array<[number, number]>>;
  state: "progressive" | "official";
  detectionCount: number;
}

function toTimestamp(value: string | null): number | null {
  if (!value) return null;
  const timestamp = new Date(value).getTime();
  return Number.isFinite(timestamp) ? timestamp : null;
}

function pointInRing(
  latitude: number,
  longitude: number,
  ring: Array<[number, number]>,
): boolean {
  let inside = false;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index++) {
    const [currentLatitude, currentLongitude] = ring[index];
    const [previousLatitude, previousLongitude] = ring[previous];
    const intersects =
      currentLatitude > latitude !== previousLatitude > latitude &&
      longitude <
        ((previousLongitude - currentLongitude) *
          (latitude - currentLatitude)) /
          (previousLatitude - currentLatitude) +
          currentLongitude;
    if (intersects) inside = !inside;
  }
  return inside;
}

function pointInArea(
  latitude: number,
  longitude: number,
  area: BurnedArea,
): boolean {
  let prepared = preparedAreaCache.get(area);
  if (!prepared) {
    const latitudes = area.polygons.flatMap((ring) =>
      ring.map(([candidateLatitude]) => candidateLatitude),
    );
    const longitudes = area.polygons.flatMap((ring) =>
      ring.map(([, candidateLongitude]) => candidateLongitude),
    );
    prepared = {
      bounds: {
        west: Math.min(...longitudes),
        south: Math.min(...latitudes),
        east: Math.max(...longitudes),
        north: Math.max(...latitudes),
      },
      rings: area.polygons.map((ring) => {
        if (ring.length <= MAX_POINT_IN_POLYGON_VERTICES) return ring;
        const step = Math.ceil(
          ring.length / MAX_POINT_IN_POLYGON_VERTICES,
        );
        const simplified = ring.filter((_, index) => index % step === 0);
        if (simplified.at(-1) !== ring.at(-1)) {
          simplified.push(ring.at(-1) as [number, number]);
        }
        return simplified;
      }),
    };
    preparedAreaCache.set(area, prepared);
  }

  const { bounds, rings } = prepared;
  if (
    longitude < bounds.west ||
    longitude > bounds.east ||
    latitude < bounds.south ||
    latitude > bounds.north
  ) {
    return false;
  }

  return rings.some((ring) =>
    pointInRing(latitude, longitude, ring),
  );
}

function detectionRadiusMeters(alert: FireAlert): number {
  const resolution =
    alert.resolutionMeters ?? (alert.sensorId === "MODIS_NRT" ? 1_000 : 375);
  return Math.min(680, Math.max(280, resolution * 0.68));
}

function constrainPointToArea(
  area: BurnedArea,
  center: [number, number],
  target: [number, number],
): [number, number] {
  if (pointInArea(target[0], target[1], area)) return target;

  let insideRatio = 0;
  let outsideRatio = 1;
  for (let iteration = 0; iteration < 9; iteration += 1) {
    const ratio = (insideRatio + outsideRatio) / 2;
    const candidate: [number, number] = [
      center[0] + (target[0] - center[0]) * ratio,
      center[1] + (target[1] - center[1]) * ratio,
    ];
    if (pointInArea(candidate[0], candidate[1], area)) {
      insideRatio = ratio;
    } else {
      outsideRatio = ratio;
    }
  }

  return [
    center[0] + (target[0] - center[0]) * insideRatio,
    center[1] + (target[1] - center[1]) * insideRatio,
  ];
}

function buildDetectionFootprint(
  alert: FireAlert,
  area: BurnedArea,
): Array<[number, number]> {
  const radiusMeters = detectionRadiusMeters(alert);
  const latitudeRadius = radiusMeters / EARTH_METERS_PER_DEGREE;
  const longitudeRadius =
    radiusMeters /
    (EARTH_METERS_PER_DEGREE *
      Math.max(0.2, Math.cos((alert.latitude * Math.PI) / 180)));
  const center: [number, number] = [alert.latitude, alert.longitude];
  const ring: Array<[number, number]> = [];

  for (let segment = 0; segment < FOOTPRINT_SEGMENTS; segment += 1) {
    const angle = (segment / FOOTPRINT_SEGMENTS) * Math.PI * 2;
    ring.push(
      constrainPointToArea(area, center, [
        alert.latitude + Math.sin(angle) * latitudeRadius,
        alert.longitude + Math.cos(angle) * longitudeRadius,
      ]),
    );
  }
  ring.push(ring[0]);
  return ring;
}

function deduplicateDetections(alerts: FireAlert[]): FireAlert[] {
  const cells = new Map<string, FireAlert>();
  const latitudeStep = SNAP_METERS / EARTH_METERS_PER_DEGREE;

  for (const alert of alerts) {
    const longitudeStep =
      SNAP_METERS /
      (EARTH_METERS_PER_DEGREE *
        Math.max(0.2, Math.cos((alert.latitude * Math.PI) / 180)));
    const key = `${Math.round(alert.latitude / latitudeStep)}:${Math.round(
      alert.longitude / longitudeStep,
    )}`;
    const previous = cells.get(key);
    if (
      !previous ||
      detectionRadiusMeters(alert) > detectionRadiusMeters(previous)
    ) {
      cells.set(key, alert);
    }
  }

  return [...cells.values()].slice(0, MAX_FOOTPRINTS_PER_AREA);
}

export function buildBurnedAreaTimeline(
  areas: BurnedArea[],
  alerts: FireAlert[],
  selectedTime: string | null,
): DisplayedBurnedArea[] {
  const targetTime = toTimestamp(selectedTime) ?? Date.now();
  const alertTimeline = alerts
    .filter((alert) => alert.source === "NASA FIRMS" && alert.sensorId)
    .map((alert) => ({ alert, acquiredAt: new Date(alert.acquiredAt).getTime() }))
    .filter(({ acquiredAt }) => Number.isFinite(acquiredAt) && acquiredAt <= targetTime);

  return areas.flatMap((area): DisplayedBurnedArea[] => {
    const firedAt = toTimestamp(area.firedAt);
    if (firedAt === null || targetTime < firedAt) return [];

    const finalAt = toTimestamp(area.finalAt);
    if (finalAt !== null && targetTime >= finalAt) {
      return [
        {
          area,
          polygons: area.polygons,
          state: "official",
          detectionCount: 0,
        },
      ];
    }

    const detections = alertTimeline
      .filter(({ acquiredAt }) => acquiredAt >= firedAt)
      .map(({ alert }) => alert)
      .filter((alert) => pointInArea(alert.latitude, alert.longitude, area));
    if (detections.length === 0) return [];

    const uniqueDetections = deduplicateDetections(detections);
    return [
      {
        area,
        polygons: uniqueDetections.map((alert) =>
          buildDetectionFootprint(alert, area),
        ),
        state: "progressive",
        detectionCount: detections.length,
      },
    ];
  });
}
