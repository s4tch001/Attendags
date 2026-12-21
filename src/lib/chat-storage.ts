export const CHAT_IMAGE_MAX_BYTES = 2_000_000;
export const CHAT_STORAGE_MAX_BYTES = 9_000_000_000;

const manilaOffset = 8 * 60 * 60 * 1000;

// Cleanup starts at 00:00 in Manila (16:00 UTC on the preceding date).
export function nextChatDeletionAt(now: number) {
  const manila = new Date(now + manilaOffset);
  return Date.UTC(manila.getUTCFullYear(), manila.getUTCMonth(), manila.getUTCDate() + 1) - manilaOffset;
}

export function chatExpiresAt(createdAt: number) {
  const manila = new Date(createdAt + manilaOffset);
  // Find the first cleanup whose retained period begins after the message's
  // calendar day. If the corresponding day does not exist in the target
  // month, that first cleanup is the first day of the following month.
  const dayAfter = new Date(Date.UTC(manila.getUTCFullYear(), manila.getUTCMonth(), manila.getUTCDate() + 1));
  const year = dayAfter.getUTCFullYear();
  const month = dayAfter.getUTCMonth() + 3;
  const day = dayAfter.getUTCDate();
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return (day <= lastDay ? Date.UTC(year, month, day) : Date.UTC(year, month + 1, 1)) - manilaOffset;
}

export function chatRetentionCutoff(now: number) {
  const manila = new Date(now + manilaOffset);
  const year = manila.getUTCFullYear();
  const month = manila.getUTCMonth() - 3;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return Date.UTC(year, month, Math.min(manila.getUTCDate(), lastDay)) - manilaOffset;
}

function fourCC(bytes: Uint8Array, offset: number, value: string) {
  return [...value].every((character, index) => bytes[offset + index] === character.charCodeAt(0));
}

function isStaticPng(bytes: Uint8Array, view: DataView) {
  if (bytes.byteLength < 45 || view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a ||
    view.getUint32(8) !== 13 || !fourCC(bytes, 12, "IHDR")) return false;
  let hasPixels = false;
  for (let offset = 8; offset + 12 <= bytes.byteLength;) {
    const size = view.getUint32(offset);
    const end = offset + 12 + size;
    if (end > bytes.byteLength) return false;
    if (fourCC(bytes, offset + 4, "acTL") || fourCC(bytes, offset + 4, "fcTL") || fourCC(bytes, offset + 4, "fdAT")) return false;
    if (fourCC(bytes, offset + 4, "IDAT")) hasPixels = true;
    if (fourCC(bytes, offset + 4, "IEND")) return hasPixels && size === 0 && end === bytes.byteLength;
    offset = end;
  }
  return false;
}

function isStaticSourceWebP(bytes: Uint8Array, view: DataView) {
  if (bytes.byteLength < 26 || !fourCC(bytes, 0, "RIFF") || !fourCC(bytes, 8, "WEBP") ||
    view.getUint32(4, true) !== bytes.byteLength - 8) return false;
  let frames = 0;
  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const size = view.getUint32(offset + 4, true);
    const end = offset + 8 + size + size % 2;
    if (end > bytes.byteLength) return false;
    if (fourCC(bytes, offset, "ANIM") || fourCC(bytes, offset, "ANMF")) return false;
    if (fourCC(bytes, offset, "VP8X") && (size !== 10 || bytes[offset + 8] & 0x02)) return false;
    if (fourCC(bytes, offset, "VP8L")) {
      if (size < 6 || bytes[offset + 8] !== 0x2f) return false;
      frames++;
    }
    if (fourCC(bytes, offset, "VP8 ")) {
      if (size < 10 || bytes[offset + 8] & 1 || bytes[offset + 11] !== 0x9d ||
        bytes[offset + 12] !== 0x01 || bytes[offset + 13] !== 0x2a) return false;
      frames++;
    }
    offset = end;
  }
  return offset === bytes.byteLength && frames === 1;
}

function gifSubBlocksEnd(bytes: Uint8Array, offset: number) {
  while (offset < bytes.byteLength) {
    const size = bytes[offset++];
    if (size === 0) return offset;
    offset += size;
  }
  return -1;
}

function isStaticGif(bytes: Uint8Array) {
  if (bytes.byteLength < 14 || (!fourCC(bytes, 0, "GIF87a") && !fourCC(bytes, 0, "GIF89a"))) return false;
  const globalColors = bytes[10];
  let offset = 13 + (globalColors & 0x80 ? 3 * (2 ** ((globalColors & 7) + 1)) : 0);
  let frames = 0;
  while (offset < bytes.byteLength) {
    const marker = bytes[offset++];
    if (marker === 0x3b) return frames === 1 && offset === bytes.byteLength;
    if (marker === 0x21) {
      if (offset >= bytes.byteLength || bytes[offset++] === 0x01) return false;
    } else if (marker === 0x2c) {
      if (++frames > 1 || offset + 9 >= bytes.byteLength) return false;
      const localColors = bytes[offset + 8];
      offset += 9 + (localColors & 0x80 ? 3 * (2 ** ((localColors & 7) + 1)) : 0);
      if (offset >= bytes.byteLength) return false;
      offset++; // LZW minimum code size.
    } else {
      return false;
    }
    offset = gifSubBlocksEnd(bytes, offset);
    if (offset < 0) return false;
  }
  return false;
}

function isBmp(bytes: Uint8Array, view: DataView) {
  if (bytes.byteLength < 26 || !fourCC(bytes, 0, "BM") || view.getUint32(2, true) !== bytes.byteLength) return false;
  const headerSize = view.getUint32(14, true);
  const pixelOffset = view.getUint32(10, true);
  return (headerSize === 12 || headerSize >= 40) && pixelOffset >= 14 + headerSize && pixelOffset < bytes.byteLength;
}

// Check the source's bytes before decoding it in the browser. The filename and
// supplied MIME type are untrusted, and animated inputs are unsupported.
export function sourceChatImageType(bytes: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | "image/gif" | "image/bmp" | null {
  if (bytes.byteLength < 8 || bytes.byteLength > CHAT_IMAGE_MAX_BYTES) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff &&
    bytes[bytes.byteLength - 2] === 0xff && bytes[bytes.byteLength - 1] === 0xd9) return "image/jpeg";
  if (isStaticPng(bytes, view)) return "image/png";
  if (isStaticSourceWebP(bytes, view)) return "image/webp";
  if (isStaticGif(bytes)) return "image/gif";
  if (isBmp(bytes, view)) return "image/bmp";
  return null;
}

// Validate the actual container and lossless bitstream header, rejecting lossy
// WebP, animation, metadata chunks, invalid sizes and unknown trailing data.
export function isLosslessWebP(bytes: Uint8Array) {
  if (bytes.byteLength < 26 || bytes.byteLength > CHAT_IMAGE_MAX_BYTES ||
    !fourCC(bytes, 0, "RIFF") || !fourCC(bytes, 8, "WEBP")) return false;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(4, true) !== bytes.byteLength - 8) return false;

  let offset = 12;
  let canvasWidth = 0;
  let canvasHeight = 0;
  if (fourCC(bytes, offset, "VP8X")) {
    if (bytes.byteLength < 44 || view.getUint32(offset + 4, true) !== 10 ||
      bytes[20] & ~0x10 || bytes[21] || bytes[22] || bytes[23]) return false;
    canvasWidth = 1 + (bytes[24] | bytes[25] << 8 | bytes[26] << 16);
    canvasHeight = 1 + (bytes[27] | bytes[28] << 8 | bytes[29] << 16);
    offset += 18;
  }

  if (!fourCC(bytes, offset, "VP8L")) return false;
  const size = view.getUint32(offset + 4, true);
  const paddedSize = size + size % 2;
  if (size < 6 || offset + 8 + paddedSize !== bytes.byteLength ||
    (size % 2 !== 0 && bytes[bytes.byteLength - 1] !== 0) || bytes[offset + 8] !== 0x2f) return false;

  const header = view.getUint32(offset + 9, true);
  const width = (header & 0x3fff) + 1;
  const height = ((header >> 14) & 0x3fff) + 1;
  // Limit decoded pixel memory as well as the compressed file size.
  return (header >>> 29) === 0 && width * height <= 16_000_000 &&
    (canvasWidth === 0 || (canvasWidth === width && canvasHeight === height));
}
