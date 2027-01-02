const CREDIT = /^(?:feat\.?|ft\.?|featuring|with|prod\.|produced by)\s/i;
const SAME_RECORDING = new RegExp(
  `^(?:${[
    String.raw`(?:\d{4}\s+)?(?:digital(?:ly)?\s+)?remaster(?:ed)?(?:\s+\d{4})?(?:\s+version)?`,
    String.raw`(?:radio|single|album|original|short|clean|explicit|dirty|mono|stereo)(?:\s+(?:edit|version|mix))?`,
    "edit",
  ].join("|")})$`,
  "i",
);
const TRAILING_BRACKETS = /\s*[([]([^()[\]]*)[)\]]\s*$/;
const TRAILING_DASH = /\s+-\s+([^-]+)$/;
const BRACKETED_CREDIT = /\s*[([](?:feat\.?|ft\.?|featuring|with|prod\.|produced by)\s[^)\]]*[)\]]/gi;
const BARE_CREDIT = /[\s,;:-]+(?:feat\.?|ft\.?|featuring|prod\.)\s.*$/i;
const DISTINCT_VERSION =
  /\b(?:remix|mix|live|acoustic|instrumental|demo|dub|vip|bootleg|cover|karaoke|a\s*cappella|acapella|reprise|interlude|intro|outro|skit|extended|club|stripped|unplugged|slowed|sped\s*up|nightcore|version|edit|pt\.?|part|remaster(?:ed)?|re-?record(?:ed)?|session|bonus|deluxe|radio|alt(?:ernate)?|piano|orchestral|symphonic|chopped|screwed)\b/i;

export function fold(text: string) {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .normalize("NFC");
}

export function slug(text: string) {
  return fold(text)
    .replace(/['’.]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "");
}

function idPart(text: string) {
  return slug(text) || text.trim().toLowerCase();
}

function trailingParenthetical(text: string): { prefix: string; inner: string } | null {
  const trimmed = text.trimEnd();
  const closing = trimmed[trimmed.length - 1];
  if (closing !== ")" && closing !== "]") return null;
  const opening = closing === ")" ? "(" : "[";
  let depth = 0;
  let openIdx = -1;
  for (let i = trimmed.length - 1; i >= 0; i--) {
    const char = trimmed[i];
    if (char === closing) depth++;
    else if (char === opening) {
      depth--;
      if (depth === 0) {
        openIdx = i;
        break;
      }
    }
  }
  if (openIdx <= 0 || !/\s/.test(trimmed[openIdx - 1])) return null;
  const prefix = trimmed.slice(0, openIdx).trim();
  const inner = trimmed.slice(openIdx + 1, trimmed.length - 1).trim();
  return prefix && inner ? { prefix, inner } : null;
}

function withoutTrailingLabels(title: string) {
  let current = title;
  for (;;) {
    const match = current.match(TRAILING_BRACKETS) ?? current.match(TRAILING_DASH);
    const label = match?.[1].trim() ?? "";
    if (match && (SAME_RECORDING.test(label) || CREDIT.test(label))) {
      current = current.slice(0, match.index);
      continue;
    }
    const paren = trailingParenthetical(current);
    if (paren && slug(paren.prefix) && slug(paren.inner) === slug(paren.prefix)) {
      current = paren.prefix;
      continue;
    }
    return current;
  }
}

export function songTitle(title: string) {
  const trimmed = title.trim();
  const withoutCredits = withoutTrailingLabels(trimmed).replace(BRACKETED_CREDIT, "").replace(BARE_CREDIT, "");
  const clean = withoutTrailingLabels(withoutCredits);
  return clean.trim() || trimmed;
}

export function baseTitleWithoutSubtitle(title: string): string | null {
  const clean = songTitle(title);
  const paren = trailingParenthetical(clean);
  if (!paren) return null;
  if (DISTINCT_VERSION.test(paren.inner)) return null;
  const base = songTitle(paren.prefix);
  return base && slug(base) ? base : null;
}

export function songArtist(artist: string) {
  const trimmed = artist.trim();
  return trimmed.replace(BRACKETED_CREDIT, "").replace(BARE_CREDIT, "").trim() || trimmed;
}

export function artistIdFor(artist: string) {
  return idPart(songArtist(artist));
}

export function titleIdFor(title: string) {
  return idPart(songTitle(title));
}

export function albumIdFor(artist: string, album: string) {
  const artistId = artistIdFor(artist);
  const title = slug(album.replace(/\s+/g, " ").trim().slice(0, 300));
  return artistId && title ? `${artistId}-${title}` : null;
}

const MAIN_ARTIST_SPLIT = /\s*(?:,|&|;|\/|•|·|×|\bx\b|\bfeat\.?|\bft\.?|\bfeaturing\b)\s*/i;
export const SONG_ID = /^[A-Za-z0-9_:-]{1,64}$/;
export const PLAYLIST_ID = /^[A-Za-z0-9_:=-]{1,256}$/;
const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function artistParts(artist: string) {
  return songArtist(artist)
    .split(MAIN_ARTIST_SPLIT)
    .map((part) => part.trim())
    .filter(Boolean);
}

export function mainArtist(artist: string) {
  return artistParts(artist)[0] ?? artist.trim();
}

export function isSongId(id: string) {
  return SONG_ID.test(id);
}

export function isPlaylistId(id: string) {
  return PLAYLIST_ID.test(id);
}

export function validMbid(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return MBID.test(trimmed) ? trimmed.toLowerCase() : undefined;
}

export function trackIdFor(artist: string, title: string) {
  return `${artistIdFor(artist)}-${titleIdFor(title)}`;
}

export function canonicalTrackKey(artist: string, title: string): string | null {
  const primary = artistIdFor(mainArtist(artist));
  const cleanTitle = slug(songTitle(title));
  return primary && cleanTitle ? `${primary}\0${cleanTitle}` : null;
}

export function isPrimaryArtistOnly(artist: string) {
  return artistIdFor(artist) === artistIdFor(mainArtist(artist));
}
