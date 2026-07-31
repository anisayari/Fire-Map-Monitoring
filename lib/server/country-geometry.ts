import "server-only";
import type { MonitoredCountry } from "@/lib/countries";

type Position = [number, number];
type PolygonCoordinates = Position[][];
type MultiPolygonCoordinates = PolygonCoordinates[];

interface BoundaryMetadata {
  simplifiedGeometryGeoJSON?: string;
}

interface BoundaryFeatureCollection {
  features?: Array<{
    geometry?: {
      type?: "Polygon" | "MultiPolygon";
      coordinates?: PolygonCoordinates | MultiPolygonCoordinates;
    };
  }>;
}

const geometryPromises = new Map<
  string,
  Promise<MultiPolygonCoordinates>
>();

function pointInRing(
  longitude: number,
  latitude: number,
  ring: Position[],
): boolean {
  let inside = false;
  for (
    let current = 0, previous = ring.length - 1;
    current < ring.length;
    previous = current, current += 1
  ) {
    const [currentLongitude, currentLatitude] = ring[current];
    const [previousLongitude, previousLatitude] = ring[previous];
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

function pointInPolygon(
  longitude: number,
  latitude: number,
  polygon: PolygonCoordinates,
): boolean {
  const [outerRing, ...holes] = polygon;
  return (
    Boolean(outerRing && pointInRing(longitude, latitude, outerRing)) &&
    !holes.some((hole) => pointInRing(longitude, latitude, hole))
  );
}

function normalizeGeometry(
  payload: BoundaryFeatureCollection,
): MultiPolygonCoordinates {
  const geometry = payload.features?.[0]?.geometry;
  if (!geometry?.coordinates) {
    throw new Error("La frontière nationale ne contient aucune géométrie.");
  }
  if (geometry.type === "MultiPolygon") {
    return geometry.coordinates as MultiPolygonCoordinates;
  }
  if (geometry.type === "Polygon") {
    return [geometry.coordinates as PolygonCoordinates];
  }
  throw new Error("Le format de la frontière nationale est invalide.");
}

async function getCountryGeometry(
  country: MonitoredCountry,
): Promise<MultiPolygonCoordinates> {
  const cached = geometryPromises.get(country.code);
  if (cached) return cached;

  const request = (async () => {
    const metadataResponse = await fetch(
      `https://www.geoboundaries.org/api/current/gbOpen/${country.iso3}/ADM0/`,
      {
        next: { revalidate: 86_400 },
        signal: AbortSignal.timeout(12_000),
      },
    );
    if (!metadataResponse.ok) {
      throw new Error(`geoBoundaries HTTP ${metadataResponse.status}`);
    }
    const metadata = (await metadataResponse.json()) as BoundaryMetadata;
    if (!metadata.simplifiedGeometryGeoJSON) {
      throw new Error("geoBoundaries n'a pas fourni de frontière simplifiée.");
    }

    const geometryResponse = await fetch(metadata.simplifiedGeometryGeoJSON, {
      next: { revalidate: 86_400 },
      signal: AbortSignal.timeout(20_000),
    });
    if (!geometryResponse.ok) {
      throw new Error(`Frontière geoBoundaries HTTP ${geometryResponse.status}`);
    }
    return normalizeGeometry(
      (await geometryResponse.json()) as BoundaryFeatureCollection,
    );
  })();
  geometryPromises.set(country.code, request);

  try {
    return await request;
  } catch (error) {
    geometryPromises.delete(country.code);
    throw error;
  }
}

function isInsideBbox(
  point: { latitude: number; longitude: number },
  country: MonitoredCountry,
): boolean {
  const [west, south, east, north] = country.bbox;
  return (
    point.longitude >= west &&
    point.longitude <= east &&
    point.latitude >= south &&
    point.latitude <= north
  );
}

export async function filterToCountry<
  T extends { latitude: number; longitude: number },
>(points: T[], country: MonitoredCountry): Promise<T[]> {
  const candidates = points.filter((point) => isInsideBbox(point, country));
  try {
    const geometry = await getCountryGeometry(country);
    return candidates.filter((point) =>
      geometry.some((polygon) =>
        pointInPolygon(point.longitude, point.latitude, polygon),
      ),
    );
  } catch {
    // The provider bbox remains a truthful fallback when the optional boundary
    // service is temporarily unavailable.
    return candidates;
  }
}
