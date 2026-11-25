const MAX_PHOTO_BYTES = 96 * 1024;
const ENCODING_PASSES = [
  { maxSide: 640, quality: 0.74 },
  { maxSide: 640, quality: 0.62 },
  { maxSide: 512, quality: 0.66 },
  { maxSide: 416, quality: 0.56 },
] as const;

function readPhoto(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error("Foto tidak dapat diproses. Coba lagi."));
    reader.readAsDataURL(blob);
  });
}

export async function encodeAttendancePhoto(video: HTMLVideoElement) {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Foto tidak dapat diambil. Coba lagi.");

  // Freeze one camera frame. Every compression pass uses this same photo.
  const scale = Math.min(1, ENCODING_PASSES[0].maxSide / Math.max(video.videoWidth, video.videoHeight));
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
  context.setTransform(-1, 0, 0, 1, canvas.width, 0);
  context.drawImage(video, 0, 0, canvas.width, canvas.height);

  let resized: HTMLCanvasElement | undefined;
  for (const { maxSide, quality } of ENCODING_PASSES) {
    let source = canvas;
    if (maxSide < Math.max(canvas.width, canvas.height)) {
      resized ??= document.createElement("canvas");
      const ratio = maxSide / Math.max(canvas.width, canvas.height);
      resized.width = Math.max(1, Math.round(canvas.width * ratio));
      resized.height = Math.max(1, Math.round(canvas.height * ratio));
      const resizeContext = resized.getContext("2d");
      if (!resizeContext) break;
      resizeContext.drawImage(canvas, 0, 0, resized.width, resized.height);
      source = resized;
    }
    const blob = await new Promise<Blob | null>((resolve) => source.toBlob(resolve, "image/jpeg", quality));
    if (!blob || blob.type !== "image/jpeg" || blob.size === 0) break;
    if (blob.size <= MAX_PHOTO_BYTES) return readPhoto(blob);
  }
  throw new Error("Foto bukti tidak dapat diperkecil. Coba lagi dengan pencahayaan yang baik.");
}
