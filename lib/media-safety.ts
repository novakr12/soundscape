const PLAYABLE = /^(audio\/|video\/|application\/ogg\b|application\/octet-stream\b)/i;
const PICTURE = /^image\/(jpeg|pjpeg|png|webp|gif|avif|bmp)\b/i;

export const MEDIA_SAFETY = {
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; sandbox",
} as const;

export function isPlayableType(type: string | null) {
  return PLAYABLE.test((type ?? "").trim());
}

export function isPictureType(type: string | null) {
  return PICTURE.test((type ?? "").trim());
}

export function withMediaSafety(headers: Headers) {
  for (const [name, value] of Object.entries(MEDIA_SAFETY)) headers.set(name, value);
  return headers;
}
