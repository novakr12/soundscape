import type { Sql } from "postgres";
import { sql } from "./postgres";

import { MIN_QUERY_LENGTH } from "./search-limits";

export { MIN_QUERY_LENGTH };
export const FUZZY_FROM = 4;
const FUZZY_CUTOFF = "0.5";
const MAX_TERMS = 12;

export type SongResult = { trackId: string; title: string; artist: string; cover?: string; plays: number };
export type AlbumResult = {
  albumId: string;
  title: string;
  artist: string;
  cover?: string;
  plays: number;
  href?: string;
};
export type ArtistResult = {
  artistId: string;
  name: string;
  cover?: string;
  photo: boolean;
  plays: number;
  listeners: number;
};

function searchTerms(text: string) {
  const whole = text.trim().replace(/\s+/g, " ").slice(0, 100);
  if (!whole) return null;
  const terms = whole
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .slice(0, MAX_TERMS);
  if (terms.length === 0) return null;
  return {
    whole,
    count: terms.length,
    allExact: terms.join(" & "),
    allPrefix: terms.map((term) => `${term}:*`).join(" & "),
    anyExact: terms.join(" | "),
    anyPrefix: terms.map((term) => `${term}:*`).join(" | "),
    fuzzy: whole.length >= FUZZY_FROM ? whole : null,
  };
}

type Terms = NonNullable<ReturnType<typeof searchTerms>>;

export function fuzzyQuery(text: string) {
  return searchTerms(text)?.fuzzy ?? null;
}

function plainQuery(db: Sql, terms: Terms) {
  return db`plainto_tsquery('simple', fuzzy_text(${terms.whole}))`;
}

function stripped(db: Sql, expr: string) {
  return db`btrim(regexp_replace(regexp_replace(${db.unsafe(expr)}, '[^[:alnum:][:space:]]+', '', 'g'), '[[:space:]]+', ' ', 'g'))`;
}

function strippedQuery(db: Sql, terms: Terms) {
  return db`btrim(regexp_replace(regexp_replace(fuzzy_text(${terms.whole}), '[^[:alnum:][:space:]]+', '', 'g'), '[[:space:]]+', ' ', 'g'))`;
}

function matches(db: Sql, column: string, terms: Terms) {
  const words = db`(search_vector(${db.unsafe(column)}) @@ search_query(${terms.anyPrefix}) OR search_vector(${db.unsafe(column)}) @@ ${plainQuery(db, terms)})`;
  if (!terms.fuzzy) return words;
  return db`(${words} OR fuzzy_text(${terms.fuzzy}) <% fuzzy_text(${db.unsafe(column)}))`;
}

function matchesArtist(db: Sql, column: string, terms: Terms) {
  const words =
    terms.count >= 2
      ? db`(search_vector(${db.unsafe(column)}) @@ search_query(${terms.allPrefix}) OR search_vector(${db.unsafe(column)}) @@ ${plainQuery(db, terms)})`
      : db`(search_vector(${db.unsafe(column)}) @@ search_query(${terms.anyPrefix}) OR search_vector(${db.unsafe(column)}) @@ ${plainQuery(db, terms)})`;
  if (!terms.fuzzy) return words;
  return db`(${words} OR fuzzy_text(${terms.fuzzy}) <% fuzzy_text(${db.unsafe(column)}))`;
}

function rankTarget(db: Sql, vecCol: string, ftCol: string, terms: Terms) {
  const similar = terms.fuzzy ? db`word_similarity(fuzzy_text(${terms.fuzzy}), ${db.unsafe(ftCol)})` : db`0`;
  return db`(
    CASE WHEN ${db.unsafe(ftCol)} = fuzzy_text(${terms.whole}) THEN 20 ELSE 0 END
    + CASE WHEN ${strippedQuery(db, terms)} <> '' AND ${stripped(db, ftCol)} = ${strippedQuery(db, terms)} THEN 12 ELSE 0 END
    + CASE
        WHEN ${db.unsafe(vecCol)} @@ ${plainQuery(db, terms)} OR ${db.unsafe(vecCol)} @@ search_query(${terms.allExact}) THEN 6
        WHEN ${db.unsafe(vecCol)} @@ search_query(${terms.allPrefix}) THEN 4
        ELSE 0
      END
    + CASE
        WHEN starts_with(${db.unsafe(ftCol)}, fuzzy_text(${terms.whole})) THEN 3
        WHEN strpos(${db.unsafe(ftCol)}, fuzzy_text(${terms.whole})) > 0 THEN 1.5
        ELSE 0
      END
    + ts_rank(${db.unsafe(vecCol)}, search_query(${terms.anyExact}), 1)
    + 0.5 * ts_rank(${db.unsafe(vecCol)}, search_query(${terms.anyPrefix}), 1)
    + similarity(fuzzy_text(${terms.whole}), ${db.unsafe(ftCol)})
    + ${similar}
  )`;
}

function combinedArtistBonus(db: Sql, titleVecCol: string, titleCol: string, artistCol: string, terms: Terms) {
  const similarArtist = terms.fuzzy
    ? db`0.5 * word_similarity(fuzzy_text(${terms.fuzzy}), fuzzy_text(${db.unsafe(artistCol)}))`
    : db`0`;
  return db`CASE
    WHEN NOT (
      ${db.unsafe(titleVecCol)} @@ ${plainQuery(db, terms)}
      OR ${db.unsafe(titleVecCol)} @@ search_query(${terms.allExact})
      OR ${db.unsafe(titleVecCol)} @@ search_query(${terms.allPrefix})
    ) THEN (
      CASE
        WHEN fuzzy_text(${db.unsafe(artistCol)} || ' ' || ${db.unsafe(titleCol)}) = fuzzy_text(${terms.whole})
          OR fuzzy_text(${db.unsafe(titleCol)} || ' ' || ${db.unsafe(artistCol)}) = fuzzy_text(${terms.whole})
        THEN 18
        ELSE 0
      END
      + CASE
          WHEN ${strippedQuery(db, terms)} <> '' AND (
            ${stripped(db, `fuzzy_text(${artistCol} || ' ' || ${titleCol})`)} = ${strippedQuery(db, terms)}
            OR ${stripped(db, `fuzzy_text(${titleCol} || ' ' || ${artistCol})`)} = ${strippedQuery(db, terms)}
          ) THEN 10
          ELSE 0
        END
      + CASE
          WHEN (${db.unsafe(titleVecCol)} || search_vector(${db.unsafe(artistCol)})) @@ ${plainQuery(db, terms)}
            OR (${db.unsafe(titleVecCol)} || search_vector(${db.unsafe(artistCol)})) @@ search_query(${terms.allExact})
          THEN 6
          WHEN (${db.unsafe(titleVecCol)} || search_vector(${db.unsafe(artistCol)})) @@ search_query(${terms.allPrefix})
          THEN 4
          ELSE 0
        END
      + 0.5 * ts_rank(search_vector(${db.unsafe(artistCol)}), search_query(${terms.anyExact}), 1)
      + 0.25 * ts_rank(search_vector(${db.unsafe(artistCol)}), search_query(${terms.anyPrefix}), 1)
      + ${similarArtist}
    )
    ELSE 0
  END`;
}

async function searching<T>(terms: Terms, run: (db: Sql) => Promise<T>): Promise<T> {
  if (!terms.fuzzy) return run(sql);
  return (await sql.begin(async (db) => {
    await db`SELECT set_config('pg_trgm.word_similarity_threshold', ${FUZZY_CUTOFF}, true)`;
    return run(db as unknown as Sql);
  })) as T;
}

export async function searchArtists(text: string, limit = 6): Promise<ArtistResult[]> {
  const terms = searchTerms(text);
  if (!terms) return [];
  const rows = await searching(
    terms,
    (db) => db`
    WITH hits AS MATERIALIZED (
      SELECT a.id, a.name, a.photo, search_vector(a.name) AS vec, fuzzy_text(a.name) AS ft
      FROM artists a
      WHERE ${matchesArtist(db, "a.name", terms)}
    ), scored AS (
      SELECT h.id, h.name, h.photo, ${rankTarget(db, "h.vec", "h.ft", terms)} AS score
      FROM hits h
    )
    SELECT sc.id, sc.name, sc.photo, sc.score, coalesce(sum(p.plays), 0) AS plays, count(DISTINCT p.user_id) AS listeners,
           (array_agg(t.cover ORDER BY p.plays DESC NULLS LAST, t.id) FILTER (WHERE t.cover IS NOT NULL))[1] AS cover
    FROM scored sc
    LEFT JOIN tracks t ON t.artist_id = sc.id
    LEFT JOIN user_track_plays p ON p.track_id = t.id
    GROUP BY sc.id, sc.name, sc.photo, sc.score
    ORDER BY sc.score DESC, plays DESC, sc.name
    LIMIT ${limit}`,
  );
  return rows.map((row) => ({
    artistId: row.id,
    name: row.name,
    cover: row.photo ?? row.cover ?? undefined,
    photo: Boolean(row.photo),
    plays: row.plays,
    listeners: row.listeners,
  }));
}

export async function searchAlbums(text: string, limit = 6): Promise<AlbumResult[]> {
  const terms = searchTerms(text);
  if (!terms) return [];
  const rows = await searching(
    terms,
    (db) => db`
    WITH hits AS MATERIALIZED (
      SELECT al.id, al.title, al.artist_id, search_vector(al.title) AS vec, fuzzy_text(al.title) AS ft
      FROM albums al
      WHERE ${matches(db, "al.title", terms)}
    ), scored AS (
      SELECT h.id, h.title, a.name AS artist,
             (${rankTarget(db, "h.vec", "h.ft", terms)} + ${combinedArtistBonus(db, "h.vec", "h.title", "a.name", terms)}) AS score
      FROM hits h JOIN artists a ON a.id = h.artist_id
    )
    SELECT sc.id, sc.title, sc.artist, sc.score, coalesce(sum(p.plays), 0) AS plays,
           (array_agg(t.cover ORDER BY t.id) FILTER (WHERE t.cover IS NOT NULL))[1] AS cover
    FROM scored sc
    LEFT JOIN tracks t ON t.album_id = sc.id
    LEFT JOIN user_track_plays p ON p.track_id = t.id
    GROUP BY sc.id, sc.title, sc.artist, sc.score
    ORDER BY sc.score DESC, plays DESC, sc.title
    LIMIT ${limit}`,
  );
  return rows.map((row) => ({
    albumId: row.id,
    title: row.title,
    artist: row.artist,
    cover: row.cover ?? undefined,
    plays: row.plays,
  }));
}

export async function searchSongs(text: string, limit = 8): Promise<SongResult[]> {
  const terms = searchTerms(text);
  if (!terms) return [];
  const rows = await searching(terms, (db) => {
    const artistBranch =
      terms.count >= 2 && terms.fuzzy
        ? db`UNION
      SELECT t.id, t.title, t.cover, t.artist_id
      FROM artists a
      JOIN tracks t ON t.artist_id = a.id
      WHERE search_vector(a.name) @@ search_query(${terms.anyPrefix})
        AND NOT (search_vector(a.name) @@ ${plainQuery(db, terms)} OR search_vector(a.name) @@ search_query(${terms.allPrefix}))
        AND (
          (fuzzy_text(${terms.fuzzy}) <% fuzzy_text(a.name || ' ' || t.title)
            AND word_similarity(fuzzy_text(${terms.fuzzy}), fuzzy_text(a.name || ' ' || t.title))
              > word_similarity(fuzzy_text(${terms.fuzzy}), fuzzy_text(a.name)) + 0.15)
          OR (${strippedQuery(db, terms)} <> '' AND (
            ${stripped(db, "fuzzy_text(a.name || ' ' || t.title)")} = ${strippedQuery(db, terms)}
            OR ${stripped(db, "fuzzy_text(t.title || ' ' || a.name)")} = ${strippedQuery(db, terms)}
          ))
        )`
        : db``;
    return db`
    WITH matched AS (
      SELECT t.id, t.title, t.cover, t.artist_id
      FROM tracks t
      WHERE ${matches(db, "t.title", terms)}
      ${artistBranch}
    ), hits AS MATERIALIZED (
      SELECT m.id, m.title, m.cover, m.artist_id, search_vector(m.title) AS vec, fuzzy_text(m.title) AS ft
      FROM matched m
    ), scored AS (
      SELECT h.id, h.title, a.name AS artist, h.cover,
             (${rankTarget(db, "h.vec", "h.ft", terms)} + ${combinedArtistBonus(db, "h.vec", "h.title", "a.name", terms)}) AS score
      FROM hits h JOIN artists a ON a.id = h.artist_id
    ), top AS (
      SELECT sc.id, sc.title, sc.artist, sc.cover, sc.score
      FROM scored sc
      ORDER BY sc.score DESC, sc.title, sc.artist
      LIMIT ${limit}
    )
    SELECT top.id, top.title, top.artist, top.cover, top.score, coalesce(sum(p.plays), 0) AS plays
    FROM top
    LEFT JOIN user_track_plays p ON p.track_id = top.id
    GROUP BY top.id, top.title, top.artist, top.cover, top.score
    ORDER BY top.score DESC, top.title, top.artist`;
  });
  return rows.map((row) => ({
    trackId: row.id,
    title: row.title,
    artist: row.artist,
    cover: row.cover ?? undefined,
    plays: row.plays,
  }));
}

export async function searchUsers(text: string, viewer: string | null, limit = 8): Promise<string[]> {
  const needle = text.toLowerCase().replace(/\s+/g, "");
  if (needle.length < MIN_QUERY_LENGTH) return [];
  const rows = await sql`
    SELECT username
    FROM users
    WHERE strpos(username, ${needle}) > 0
      AND (NOT is_private OR username = ${viewer})
    ORDER BY starts_with(username, ${needle}) DESC, username ASC
    LIMIT ${limit}`;
  return rows.map((row) => row.username as string);
}
