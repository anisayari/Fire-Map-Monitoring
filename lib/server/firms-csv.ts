import type { MonitoredCountry } from "@/lib/countries";
import type {
  CountryArea,
  FireAlert,
  FirmsSensorId,
  FirmsSensorLabel,
} from "@/lib/types";

export interface FirmsSensor {
  id: FirmsSensorId;
  label: FirmsSensorLabel;
  resolutionMeters: number;
}

const confidenceMap: Record<string, FireAlert["confidence"]> = {
  h: "élevée",
  high: "élevée",
  n: "nominale",
  nominal: "nominale",
  l: "faible",
  low: "faible",
};

function parseCsvLine(line: string): string[] {
  const values: string[] = [];
  let current = "";
  let quoted = false;

  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === '"') {
      if (quoted && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === "," && !quoted) {
      values.push(current.trim());
      current = "";
    } else {
      current += character;
    }
  }
  values.push(current.trim());
  return quoted ? [] : values;
}

function describeCountryArea(
  latitude: number,
  longitude: number,
  country: MonitoredCountry,
): CountryArea {
  const [west, south, east, north] = country.bbox;
  const horizontal = (longitude - west) / (east - west);
  const vertical = (latitude - south) / (north - south);
  if (vertical >= 0.72) return "north";
  if (vertical <= 0.32 && horizontal < 0.5) return "south-west";
  if (vertical <= 0.32) return "south-east";
  if (horizontal <= 0.28) return "west";
  if (horizontal >= 0.72) return "east";
  return "center";
}

function describeAreaInFrench(
  area: CountryArea,
  country: MonitoredCountry,
): string {
  const labels: Record<CountryArea, string> = {
    north: "Nord",
    "south-west": "Sud-Ouest",
    "south-east": "Sud-Est",
    west: "Ouest",
    east: "Est",
    center: "Centre",
  };
  return `${labels[area]} · ${country.names.fr}`;
}

function readNumber(value: string | undefined) {
  if (!value || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value)) {
    return null;
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function parseConfidence(value: string | undefined): FireAlert["confidence"] {
  const name = value?.toLowerCase();
  if (name && Object.hasOwn(confidenceMap, name)) return confidenceMap[name];
  const numeric = readNumber(value);
  if (numeric === null) return "nominale";
  if (numeric >= 80) return "élevée";
  return numeric >= 30 ? "nominale" : "faible";
}

function acquisitionDate(date: string, time: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{1,4}$/.test(time)) return null;
  const hhmm = time.padStart(4, "0");
  const iso = `${date}T${hhmm.slice(0, 2)}:${hhmm.slice(2)}:00.000Z`;
  const timestamp = Date.parse(iso);
  // Date.parse silently moves 24:00 or 30 February into the following day.
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === iso
    ? iso
    : null;
}

export function parseFirmsBatch(
  raw: string,
  sensor: FirmsSensor,
  country: MonitoredCountry,
): FireAlert[] {
  const [first, ...lines] = raw.trim().split(/\r?\n/).filter((line) => line.trim());
  const headers = parseCsvLine(first ?? "");
  const required = ["latitude", "longitude", "acq_date", "acq_time"];
  if (required.some((key) => !headers.includes(key))) {
    throw new Error(`${sensor.label} n'a pas retourné le format CSV attendu.`);
  }

  const alerts: FireAlert[] = [];
  const [west, south, east, north] = country.bbox;
  for (const line of lines) {
    const values = parseCsvLine(line);
    if (values.length !== headers.length) continue;
    const row = Object.fromEntries(headers.map((key, index) => [key, values[index]]));
    const latitude = readNumber(row.latitude);
    const longitude = readNumber(row.longitude);
    const acquiredAt = acquisitionDate(row.acq_date, row.acq_time);
    if (
      !acquiredAt || latitude === null || longitude === null ||
      latitude < south || latitude > north || longitude < west || longitude > east
    ) continue;

    const area = describeCountryArea(latitude, longitude, country);
    const location = describeAreaInFrench(area, country);
    const time = row.acq_time.padStart(4, "0");
    alerts.push({
      id: `firms-${sensor.id}-${row.acq_date}-${time}-${latitude.toFixed(5)}-${longitude.toFixed(5)}`,
      title: `Anomalie thermique — ${location}`,
      location,
      area,
      countryCode: country.code,
      latitude,
      longitude,
      acquiredAt,
      source: "NASA FIRMS",
      sensorId: sensor.id,
      sensor: sensor.label,
      resolutionMeters: sensor.resolutionMeters,
      confidence: parseConfidence(row.confidence),
      fireRadiativePower: readNumber(row.frp),
      brightness: readNumber(row.bright_ti4) ?? readNumber(row.brightness),
      dayNight: row.daynight === "D" ? "jour" : row.daynight === "N" ? "nuit" : null,
    });
  }

  // A header-only CSV is a successful query with zero detections. A body
  // with no usable records cannot support the same conclusion.
  if (lines.length && !alerts.length) {
    throw new Error(`${sensor.label} n'a retourné aucune observation valide.`);
  }
  return alerts;
}
