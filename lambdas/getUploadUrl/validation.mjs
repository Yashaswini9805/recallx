const ALLOWED_TYPES = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
]);

export function getAllowedImageExtension(contentType) {
  return ALLOWED_TYPES.get(contentType) || null;
}

export function isValidUploadSize(fileSize, maxBytes) {
  return Number.isInteger(fileSize) && fileSize > 0 && fileSize <= maxBytes;
}
