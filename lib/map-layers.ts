import type { BurnedArea, WindPayload } from "@/lib/types";
import type { CountryCode } from "@/lib/countries";

export type Bbox = [number, number, number, number];

export function readBounds(value: string | null): Bbox | null {
  const fields = value?.split(",").map((field) => field.trim());
  if (!fields || fields.length !== 4 || fields.some((field) =>
    !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(field)
  )) return null;
  const [west, south, east, north] = fields.map(Number);
  if (!(west >= -180 && west < east && east <= 180 &&
        south >= -90 && south < north && north <= 90)) return null;
  return [west, south, east, north];
}

export function clipBounds(bounds: Bbox, country: Bbox): Bbox | null {
  const west = Math.max(bounds[0], country[0]);
  const south = Math.max(bounds[1], country[1]);
  const east = Math.min(bounds[2], country[2]);
  const north = Math.min(bounds[3], country[3]);
  return west < east && south < north ? [west, south, east, north] : null;
}

// Open-Meteo returns UTC local timestamps without a suffix. Check the calendar
// too, because Date.parse silently rolls e.g. 29 February into March.
export function readUtcTime(value: unknown): string | null {
  if (typeof value !== "string" ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?Z?$/.test(value)) return null;
  const parsed = Date.parse(value.endsWith("Z") ? value : value + "Z");
  if (!Number.isFinite(parsed)) return null;
  const iso = new Date(parsed).toISOString();
  return iso.slice(0, 16) === value.slice(0, 16) ? iso : null;
}

export function checkWind(data: WindPayload, country: CountryCode) {
  if (data?.countryCode !== country || data.state !== "ready" ||
      !Array.isArray(data.points) || !data.points.length ||
      data.points.some((point) => !point?.id ||
        !Number.isFinite(point.longitude) || Math.abs(point.longitude) > 180 ||
        !Number.isFinite(point.latitude) || Math.abs(point.latitude) > 90 ||
        !Number.isFinite(point.speedKmh) || point.speedKmh < 0 ||
        !Number.isFinite(point.directionDegrees) ||
        point.directionDegrees < 0 || point.directionDegrees > 360 ||
        !readUtcTime(point.observedAt))) {
    throw new Error("Invalid wind field");
  }
  return data.points;
}

export function checkBurnedAreas(data: { areas: BurnedArea[] }, country: CountryCode) {
  if (!Array.isArray(data?.areas) || data.areas.some((area) =>
    !area?.id || area.country !== country || !readUtcTime(area.firedAt) ||
    !Array.isArray(area.polygons) || !area.polygons.length ||
    area.polygons.some((ring) => !Array.isArray(ring) || ring.length < 4 ||
      ring.some((point) => !Array.isArray(point) ||
        !Number.isFinite(point[0]) || Math.abs(point[0]) > 90 ||
        !Number.isFinite(point[1]) || Math.abs(point[1]) > 180))
  )) throw new Error("Invalid burned areas");
  return data.areas;
}
