import { createHash, randomUUID } from "node:crypto";
import { sql } from "./postgres";

export const MAX_TOKENS = 20;
export const TOKEN_TOUCH_AFTER_MS = 60 * 60 * 1000;
const MAX_NAME = 60;
const MAX_AGENT = 200;

// Only write last_used_at once per hour (or when the user agent changes) to avoid
// turning every scrobble/API call into a database write.
export function shouldTouchToken(
  lastUsedAt: Date | null | undefined,
  lastUsedBy: string | null | undefined,
  agent: string | null,
  now = Date.now(),
): boolean {
  if (!lastUsedAt) return true;
  if (now - lastUsedAt.getTime() > TOKEN_TOUCH_AFTER_MS) return true;
  return (lastUsedBy ?? null) !== agent;
}

export class TokenError extends Error {}

export type DeviceToken = {
  id: number;
  name: string;
  hint: string;
  createdAt: Date;
  lastUsedAt?: Date;
  lastUsedBy?: string;
};

// Only the SHA-256 hash and the last 4 characters (for display) are stored.
const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export function normalizeTokenLabel(name: string): string {
  return name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME);
}

export async function createToken(userId: string, name: string): Promise<string> {
  return (await issueToken(userId, name)).token;
}

export async function issueToken(
  userId: string,
  name: string,
  replaces?: number,
): Promise<{ id: number; token: string }> {
  const label = normalizeTokenLabel(name);
  if (!label) throw new TokenError("Give the token a name, for example the app or device that will use it.");
  if (replaces !== undefined) await revokeToken(userId, replaces);
  const [{ count }] = await sql`SELECT count(*)::int AS count FROM api_tokens WHERE user_id = ${userId}`;
  if (count >= MAX_TOKENS) throw new TokenError(`You can have at most ${MAX_TOKENS} tokens. Revoke one you don't use.`);
  const token = randomUUID();
  const [row] = await sql`
    INSERT INTO api_tokens (token, user_id, name, hint)
    VALUES (${hash(token)}, ${userId}, ${label}, ${token.slice(-4)})
    RETURNING id`;
  return { id: Number(row.id), token };
}

export async function listTokens(userId: string): Promise<DeviceToken[]> {
  const rows = await sql`
    SELECT id, name, hint, created_at, last_used_at, last_used_by FROM api_tokens
    WHERE user_id = ${userId}
    ORDER BY created_at DESC, id DESC`;
  return rows.map((row) => ({
    id: Number(row.id),
    name: row.name as string,
    hint: row.hint as string,
    createdAt: row.created_at as Date,
    ...(row.last_used_at ? { lastUsedAt: row.last_used_at as Date } : {}),
    ...(row.last_used_by ? { lastUsedBy: row.last_used_by as string } : {}),
  }));
}

export async function revokeToken(userId: string, id: number) {
  const rows = await sql`DELETE FROM api_tokens WHERE user_id = ${userId} AND id = ${id} RETURNING 1`;
  return rows.length > 0;
}

export async function renameToken(userId: string, id: number, name: string): Promise<string> {
  const label = normalizeTokenLabel(name);
  if (!label) throw new TokenError("Give the token a name, for example the app or device that will use it.");
  const rows = await sql`UPDATE api_tokens SET name = ${label} WHERE user_id = ${userId} AND id = ${id} RETURNING name`;
  if (rows.length === 0) throw new TokenError("That token no longer exists.");
  return rows[0].name as string;
}

export async function revokeAuthorization(header: string | null): Promise<boolean> {
  const match = header?.match(/^token\s+(\S+)$/i);
  if (!match) return false;
  const rows = await sql`DELETE FROM api_tokens WHERE token = ${hash(match[1])} RETURNING 1`;
  return rows.length > 0;
}

export async function isAuthorizationValid(header: string | null, userId: string): Promise<boolean> {
  const match = header?.match(/^token\s+(\S+)$/i);
  if (!match) return false;
  const rows = await sql`SELECT 1 FROM api_tokens WHERE token = ${hash(match[1])} AND user_id = ${userId}`;
  return rows.length > 0;
}

export async function userForAuthorization(
  header: string | null,
  userAgent?: string | null,
  now = Date.now(),
): Promise<string | null> {
  const match = header?.match(/^token\s+(\S+)$/i);
  if (!match) return null;
  const hashed = hash(match[1]);
  const agent = userAgent?.trim().slice(0, MAX_AGENT) || null;
  const [row] = await sql`SELECT user_id, last_used_at, last_used_by FROM api_tokens WHERE token = ${hashed}`;
  if (!row) return null;
  if (
    shouldTouchToken(
      row.last_used_at as Date | null | undefined,
      row.last_used_by as string | null | undefined,
      agent,
      now,
    )
  ) {
    await sql`UPDATE api_tokens SET last_used_at = ${new Date(now)}, last_used_by = ${agent} WHERE token = ${hashed}`;
  }
  return row.user_id as string;
}
