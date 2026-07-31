import "server-only";
import type {
  ReferenceAnnotation,
  ReferenceDataset,
  ReferenceSample,
} from "@/lib/types";

const DATASET_ID = "pyronear/pyro-sdis";
const API_BASE = "https://datasets-server.huggingface.co";
const DATASET_URL = `https://huggingface.co/datasets/${DATASET_ID}`;

interface PyroSdisResult {
  ready: boolean;
  error: string | null;
  datasets: ReferenceDataset[];
}

function parseAnnotations(raw: unknown): ReferenceAnnotation[] {
  if (typeof raw !== "string") return [];
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim().split(/\s+/).map(Number))
    .filter(
      (values) =>
        values.length >= 5 && values.slice(0, 5).every(Number.isFinite),
    )
    .map(([classId, centerX, centerY, width, height]) => ({
      classId,
      centerX,
      centerY,
      width,
      height,
    }));
}

function normalizeDate(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const normalized = raw.replace(
    /T(\d{2})-(\d{2})-(\d{2})$/,
    "T$1:$2:$3Z",
  );
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function mapSample(candidate: unknown, index: number): ReferenceSample | null {
  if (!candidate || typeof candidate !== "object") return null;
  const envelope = candidate as {
    row_idx?: number;
    row?: Record<string, unknown>;
  };
  const row = envelope.row;
  const image =
    row?.image && typeof row.image === "object"
      ? (row.image as { src?: unknown })
      : null;
  if (typeof image?.src !== "string") return null;

  return {
    id: `pyro-sdis-${envelope.row_idx ?? index}`,
    imageUrl: image.src,
    imageName:
      typeof row?.image_name === "string"
        ? row.image_name
        : `Pyro-SDIS ${index + 1}`,
    partner: typeof row?.partner === "string" ? row.partner : "SDIS",
    camera: typeof row?.camera === "string" ? row.camera : "Caméra Pyronear",
    capturedAt: normalizeDate(row?.date),
    annotations: parseAnnotations(row?.annotations),
  };
}

export async function getPyroSdisDataset(): Promise<PyroSdisResult> {
  const dataset = encodeURIComponent(DATASET_ID);
  try {
    const [sizeResponse, rowsResponse] = await Promise.all([
      fetch(`${API_BASE}/size?dataset=${dataset}`, {
        next: { revalidate: 3600 },
        signal: AbortSignal.timeout(12_000),
      }),
      fetch(
        `${API_BASE}/rows?dataset=${dataset}&config=default&split=train&offset=0&length=3`,
        {
          next: { revalidate: 3600 },
          signal: AbortSignal.timeout(12_000),
        },
      ),
    ]);

    if (!sizeResponse.ok || !rowsResponse.ok) {
      throw new Error(
        `Pyro-SDIS HTTP ${sizeResponse.status}/${rowsResponse.status}`,
      );
    }

    const sizePayload = (await sizeResponse.json()) as {
      size?: { dataset?: { num_rows?: number } };
    };
    const rowsPayload = (await rowsResponse.json()) as { rows?: unknown[] };
    const samples = (rowsPayload.rows ?? [])
      .map(mapSample)
      .filter((sample): sample is ReferenceSample => sample !== null);

    return {
      ready: true,
      error: null,
      datasets: [
        {
          id: "pyro-sdis",
          label: "Pyro-SDIS",
          provider: "Pyronear · SDIS partenaires",
          description:
            "Images de caméras annotées pour entraîner et évaluer la détection de fumée. Ce corpus n'est pas un flux temps réel.",
          totalImages: sizePayload.size?.dataset?.num_rows ?? 33_636,
          smokeImages: 28_103,
          smokeInstances: 31_975,
          isOperational: false,
          url: DATASET_URL,
          samples,
        },
      ],
    };
  } catch (error) {
    return {
      ready: false,
      error:
        error instanceof Error ? error.message : "Erreur Pyro-SDIS inconnue",
      datasets: [],
    };
  }
}
