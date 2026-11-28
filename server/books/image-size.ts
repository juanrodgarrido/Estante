// Tamaño de una imagen a partir de sus primeros bytes (JPEG, PNG, GIF y WebP), sin
// dependencias. Sin `server-only` ni `@/`: lo usa también `npm run covers:backfill`.

export type ImageSize = { width: number; height: number };

/** Lee las dimensiones de la cabecera; `null` si no es un formato conocido o aún faltan bytes. */
export function readImageSize(bytes: Uint8Array): ImageSize | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u8 = (i: number) => (i < bytes.length ? bytes[i] : -1);
  const ascii = (i: number, text: string) => [...text].every((char, k) => u8(i + k) === char.charCodeAt(0));

  // PNG
  if (bytes.length >= 24 && u8(0) === 0x89 && ascii(1, "PNG")) {
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  // GIF
  if (bytes.length >= 10 && ascii(0, "GIF8")) {
    return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
  }
  // WebP (VP8 con pérdida, VP8L sin pérdida, VP8X extendido)
  if (bytes.length >= 30 && ascii(0, "RIFF") && ascii(8, "WEBP")) {
    if (ascii(12, "VP8 ")) {
      return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
    }
    if (ascii(12, "VP8L")) {
      const bits = view.getUint32(21, true);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    if (ascii(12, "VP8X")) {
      return {
        width: 1 + (u8(24) | (u8(25) << 8) | (u8(26) << 16)),
        height: 1 + (u8(27) | (u8(28) << 8) | (u8(29) << 16)),
      };
    }
    return null;
  }
  // JPEG: se recorren los bloques hasta el primer «start of frame».
  if (u8(0) === 0xff && u8(1) === 0xd8) {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (u8(i) !== 0xff) {
        i++;
        continue;
      }
      const marker = u8(i + 1);
      if (marker === 0xff) {
        i++;
        continue;
      }
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
        i += 2;
        continue;
      }
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: view.getUint16(i + 5), width: view.getUint16(i + 7) };
      }
      i += 2 + view.getUint16(i + 2);
    }
  }
  return null;
}

/**
 * Descarga solo lo necesario de la imagen (hasta `maxBytes`) para leer su
 * tamaño. `null` si la respuesta no es una imagen (404, «imagen no disponible»
 * en otro formato…). Lanza si la red falla o se agota el tiempo.
 */
export async function measureImage(
  url: string,
  { timeoutMs, headers, maxBytes = 512 * 1024 }: { timeoutMs: number; headers?: HeadersInit; maxBytes?: number },
): Promise<ImageSize | null> {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs), cache: "no-store" });
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => {});
    if (response.status === 404 || response.ok) return null;
    throw new Error(`HTTP ${response.status}`);
  }
  if (!response.headers.get("content-type")?.startsWith("image/")) {
    await response.body.cancel().catch(() => {});
    return null;
  }
  const reader = response.body.getReader();
  let buffer = new Uint8Array(0);
  try {
    while (buffer.length < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      const joined = new Uint8Array(buffer.length + value.length);
      joined.set(buffer);
      joined.set(value, buffer.length);
      buffer = joined;
      const size = readImageSize(buffer);
      if (size) return size;
    }
    return readImageSize(buffer);
  } finally {
    await reader.cancel().catch(() => {});
  }
}
