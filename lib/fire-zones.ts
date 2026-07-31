import type { FireAlert } from "@/lib/types";

export interface FireZone {
  id: string;
  positions: Array<[number, number]>;
  observationCount: number;
  sensors: string[];
  firstAcquiredAt: string;
  lastAcquiredAt: string;
}

interface ZoneCell {
  key: string;
  row: number;
  column: number;
  alerts: FireAlert[];
}

const LATITUDE_CELL_SIZE = 0.018;
const LONGITUDE_CELL_SIZE = 0.025;
const MINIMUM_OBSERVATIONS = 2;

function cellKey(row: number, column: number) {
  return `${row}:${column}`;
}

function cross(
  origin: [number, number],
  left: [number, number],
  right: [number, number],
) {
  return (
    (left[0] - origin[0]) * (right[1] - origin[1]) -
    (left[1] - origin[1]) * (right[0] - origin[0])
  );
}

function convexHull(points: Array<[number, number]>) {
  const unique = [
    ...new Map(
      points.map((point) => [
        `${point[0].toFixed(5)}:${point[1].toFixed(5)}`,
        point,
      ]),
    ).values(),
  ].sort(
    (left, right) => left[0] - right[0] || left[1] - right[1],
  );

  if (unique.length <= 2) return unique;

  const lower: Array<[number, number]> = [];
  for (const point of unique) {
    while (
      lower.length >= 2 &&
      cross(lower.at(-2)!, lower.at(-1)!, point) <= 0
    ) {
      lower.pop();
    }
    lower.push(point);
  }

  const upper: Array<[number, number]> = [];
  for (let index = unique.length - 1; index >= 0; index -= 1) {
    const point = unique[index];
    while (
      upper.length >= 2 &&
      cross(upper.at(-2)!, upper.at(-1)!, point) <= 0
    ) {
      upper.pop();
    }
    upper.push(point);
  }

  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

function circleAround(
  center: [number, number],
  radiusLatitude = 0.009,
  radiusLongitude = 0.013,
) {
  return Array.from({ length: 8 }, (_, index): [number, number] => {
    const angle = (index / 8) * Math.PI * 2;
    return [
      center[0] + Math.sin(angle) * radiusLatitude,
      center[1] + Math.cos(angle) * radiusLongitude,
    ];
  });
}

function bufferedHull(points: Array<[number, number]>) {
  const hull = convexHull(points);
  if (!hull.length) return [];
  if (hull.length === 1) return circleAround(hull[0]);
  if (hull.length === 2) {
    const [start, end] = hull;
    const latitudeDelta = end[0] - start[0];
    const longitudeDelta = end[1] - start[1];
    const length = Math.hypot(latitudeDelta, longitudeDelta) || 1;
    const latitudeOffset = (-longitudeDelta / length) * 0.009;
    const longitudeOffset = (latitudeDelta / length) * 0.013;
    return [
      [start[0] + latitudeOffset, start[1] + longitudeOffset],
      [end[0] + latitudeOffset, end[1] + longitudeOffset],
      [end[0] - latitudeOffset, end[1] - longitudeOffset],
      [start[0] - latitudeOffset, start[1] - longitudeOffset],
    ] satisfies Array<[number, number]>;
  }

  const center = hull.reduce(
    (sum, point) => [sum[0] + point[0], sum[1] + point[1]],
    [0, 0] as [number, number],
  );
  center[0] /= hull.length;
  center[1] /= hull.length;

  return hull.map((point): [number, number] => {
    const latitudeDelta = point[0] - center[0];
    const longitudeDelta = point[1] - center[1];
    const length = Math.hypot(latitudeDelta, longitudeDelta) || 1;
    return [
      point[0] + (latitudeDelta / length) * 0.007,
      point[1] + (longitudeDelta / length) * 0.01,
    ];
  });
}

export function buildFireZones(alerts: FireAlert[]): FireZone[] {
  const cells = new Map<string, ZoneCell>();
  for (const alert of alerts) {
    const row = Math.floor(alert.latitude / LATITUDE_CELL_SIZE);
    const column = Math.floor(alert.longitude / LONGITUDE_CELL_SIZE);
    const key = cellKey(row, column);
    const cell = cells.get(key) ?? { key, row, column, alerts: [] };
    cell.alerts.push(alert);
    cells.set(key, cell);
  }

  const visited = new Set<string>();
  const zones: FireZone[] = [];

  for (const origin of cells.values()) {
    if (visited.has(origin.key)) continue;
    const queue = [origin];
    const cluster: FireAlert[] = [];
    visited.add(origin.key);

    while (queue.length) {
      const cell = queue.pop()!;
      cluster.push(...cell.alerts);
      for (let rowOffset = -1; rowOffset <= 1; rowOffset += 1) {
        for (
          let columnOffset = -1;
          columnOffset <= 1;
          columnOffset += 1
        ) {
          if (rowOffset === 0 && columnOffset === 0) continue;
          const neighbor = cells.get(
            cellKey(cell.row + rowOffset, cell.column + columnOffset),
          );
          if (!neighbor || visited.has(neighbor.key)) continue;
          visited.add(neighbor.key);
          queue.push(neighbor);
        }
      }
    }

    if (cluster.length < MINIMUM_OBSERVATIONS) continue;
    const positions = bufferedHull(
      cluster.map((alert) => [alert.latitude, alert.longitude]),
    );
    if (positions.length < 3) continue;

    const timestamps = cluster
      .map((alert) => alert.acquiredAt)
      .sort(
        (left, right) =>
          new Date(left).getTime() - new Date(right).getTime(),
      );
    zones.push({
      id: `firms-zone-${origin.key}`,
      positions,
      observationCount: cluster.length,
      sensors: [
        ...new Set(
          cluster
            .map((alert) => alert.sensor)
            .filter((sensor): sensor is NonNullable<typeof sensor> =>
              Boolean(sensor),
            ),
        ),
      ],
      firstAcquiredAt: timestamps[0],
      lastAcquiredAt: timestamps.at(-1)!,
    });
  }

  return zones.sort(
    (left, right) => right.observationCount - left.observationCount,
  );
}
