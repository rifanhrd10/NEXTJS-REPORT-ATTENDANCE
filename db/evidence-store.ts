import { getEvidenceBucket } from "./runtime";

export class EvidenceStorageError extends Error {
  constructor(public readonly code: "INVALID_EVIDENCE" | "STORAGE_UNAVAILABLE", message: string) {
    super(message);
    this.name = "EvidenceStorageError";
  }
}

const MAX_EVIDENCE_BYTES = 300 * 1024;
const ALLOWED_MIME_TYPES: Record<string, true> = {
  "image/jpeg": true,
  "image/webp": true,
};

function decodeDataUrl(dataUrl: string) {
  const match = /^data:(image\/(?:jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) {
    throw new EvidenceStorageError(
      "INVALID_EVIDENCE",
      "Foto bukti harus berupa JPEG atau WebP base64.",
    );
  }
  const mimeType = match[1]!;
  if (!ALLOWED_MIME_TYPES[mimeType]) {
    throw new EvidenceStorageError("INVALID_EVIDENCE", "Format foto bukti tidak didukung.");
  }
  let binary: string;
  try {
    binary = atob(match[2]!);
  } catch {
    throw new EvidenceStorageError("INVALID_EVIDENCE", "Data foto bukti tidak valid.");
  }
  if (binary.length === 0 || binary.length > MAX_EVIDENCE_BYTES) {
    throw new EvidenceStorageError(
      "INVALID_EVIDENCE",
      `Ukuran foto bukti harus antara 1 dan ${MAX_EVIDENCE_BYTES} byte.`,
    );
  }
  return { binary, mimeType };
}

export function validateFaceEvidence(dataUrl: string) {
  decodeDataUrl(dataUrl);
}

export type StoredEvidence = {
  key: string;
  mimeType: string;
  size: number;
};

export async function storeFaceEvidence(input: {
  dataUrl: string;
  employeeId: string;
  eventId: string;
}): Promise<StoredEvidence> {
  const bucket = await getEvidenceBucket();
  if (!bucket) {
    throw new EvidenceStorageError(
      "STORAGE_UNAVAILABLE",
      "Binding object storage EVIDENCE belum tersedia.",
    );
  }
  const evidence = decodeDataUrl(input.dataUrl);
  const bytes = Uint8Array.from(evidence.binary, (character) => character.charCodeAt(0));
  const extension = evidence.mimeType === "image/webp" ? "webp" : "jpg";
  const key = `attendance/${input.employeeId}/${input.eventId}.${extension}`;
  await bucket.put(key, bytes, {
    customMetadata: {
      employeeId: input.employeeId,
      eventId: input.eventId,
    },
    httpMetadata: { contentType: evidence.mimeType },
  });
  return { key, mimeType: evidence.mimeType, size: bytes.byteLength };
}

export async function readFaceEvidence(key: string) {
  const bucket = await getEvidenceBucket();
  if (!bucket) return null;
  return bucket.get(key);
}

export async function deleteFaceEvidence(key: string) {
  const bucket = await getEvidenceBucket();
  if (!bucket) return;
  await bucket.delete(key);
}
