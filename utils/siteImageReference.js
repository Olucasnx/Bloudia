export const MAX_SITE_IMAGE_REFERENCES = 3;
export const MAX_SITE_IMAGE_REFERENCE_CHARS = 300_000;
export const MAX_SITE_IMAGE_REFERENCE_FILE_CHARS = 150_000;

const MAX_SOURCE_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_OUTPUT_IMAGE_BYTES = Math.floor(MAX_SITE_IMAGE_REFERENCE_FILE_CHARS * 3 / 4);
const MAX_IMAGE_DIMENSION = 1440;
const MAX_SOURCE_IMAGE_PIXELS = 50_000_000;
const IMAGE_MIME_TYPES = Object.freeze({
  "image/jpeg": "image/jpeg",
  "image/png": "image/png",
  "image/webp": "image/webp",
});
const IMAGE_EXTENSIONS = Object.freeze({
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
});

function imageMimeType(file) {
  const declaredType = String(file?.type ?? "").toLowerCase();
  if (Object.hasOwn(IMAGE_MIME_TYPES, declaredType)) return IMAGE_MIME_TYPES[declaredType];
  if (declaredType) return "";
  const extension = String(file?.name ?? "").split(".").pop()?.toLowerCase() ?? "";
  return IMAGE_EXTENSIONS[extension] ?? "";
}

export function isSupportedSiteImage(file) {
  return Boolean(imageMimeType(file));
}

function encodeBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  if (typeof globalThis.btoa !== "function") throw new Error("Este navegador não pode preparar a imagem.");
  return globalThis.btoa(binary);
}

function canvasBlob(canvas, quality) {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Não foi possível comprimir a imagem.")), "image/jpeg", quality);
    } catch {
      reject(new Error("Não foi possível comprimir a imagem."));
    }
  });
}

export async function prepareSiteImageReference(file) {
  const mimeType = imageMimeType(file);
  if (!mimeType) throw new Error("Use uma imagem JPEG, PNG ou WebP como referência visual.");
  if (!Number.isFinite(file?.size) || file.size <= 0 || file.size > MAX_SOURCE_IMAGE_BYTES) {
    throw new Error("Cada imagem de referência deve ter no máximo 12 MB.");
  }
  if (typeof globalThis.createImageBitmap !== "function" || typeof globalThis.document?.createElement !== "function") {
    throw new Error("A preparação de imagens não é compatível com este navegador.");
  }

  let bitmap;
  try {
    bitmap = await globalThis.createImageBitmap(file);
    const width = Number(bitmap.width);
    const height = Number(bitmap.height);
    if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1
      || width * height > MAX_SOURCE_IMAGE_PIXELS || Math.max(width, height) > 12_000) {
      throw new Error("A imagem tem dimensões grandes demais para usar como referência.");
    }

    const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(width, height));
    const canvas = globalThis.document.createElement("canvas");
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("Não foi possível preparar a imagem neste navegador.");

    let blob = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const attemptScale = scale * (1 - attempt * 0.12);
      canvas.width = Math.max(1, Math.round(width * attemptScale));
      canvas.height = Math.max(1, Math.round(height * attemptScale));
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      blob = await canvasBlob(canvas, Math.max(0.54, 0.82 - attempt * 0.07));
      if (blob.type === "image/jpeg" && blob.size > 0 && blob.size <= MAX_OUTPUT_IMAGE_BYTES) break;
    }

    if (!blob || blob.type !== "image/jpeg" || blob.size <= 0 || blob.size > MAX_OUTPUT_IMAGE_BYTES) {
      throw new Error("A imagem continua grande demais após a compressão. Escolha uma imagem menor.");
    }

    const data = encodeBase64(await blob.arrayBuffer());
    if (!data || data.length > MAX_SITE_IMAGE_REFERENCE_FILE_CHARS) {
      throw new Error("A imagem continua grande demais após a compressão. Escolha uma imagem menor.");
    }
    return { mimeType: "image/jpeg", data };
  } catch (error) {
    if (error instanceof Error && error.message) throw error;
    throw new Error("Não foi possível abrir esta imagem. Tente um arquivo JPEG, PNG ou WebP.");
  } finally {
    bitmap?.close?.();
  }
}
