import { createHash, randomBytes } from "node:crypto";
import { sql } from "./postgres";

export const SESSION_DAYS = 30;
const REFRESH_AFTER_MS = 60 * 60 * 1000;

const hash = (token: string) => createHash("sha256").update(token).digest("base64url");
const expiry = (from = Date.now()) => new Date(from + SESSION_DAYS * 24 * 60 * 60 * 1000);

export async function startSession(userId: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await sql`INSERT INTO sessions (id, user_id, expires_at) VALUES (${hash(token)}, ${userId}, ${expiry()})`;
  return token;
}

export async function sessionUser(token: string | undefined, now = Date.now()): Promise<string | null> {
  if (!token) return null;
  const [row] =
    await sql`SELECT user_id, last_seen_at FROM sessions WHERE id = ${hash(token)} AND expires_at > ${new Date(now)}`;
  if (!row) return null;
  if (now - row.last_seen_at.getTime() > REFRESH_AFTER_MS) {
    await sql`UPDATE sessions SET last_seen_at = ${new Date(now)}, expires_at = ${expiry(now)} WHERE id = ${hash(token)}`;
  }
  return row.user_id;
}

export const sessionKey = (token: string | undefined) => (token ? hash(token) : null);

export async function isSessionValid(token: string, userId: string, now = Date.now()): Promise<boolean> {
  const rows = await sql`
    SELECT 1 FROM sessions WHERE id = ${hash(token)} AND user_id = ${userId} AND expires_at > ${new Date(now)}`;
  return rows.length > 0;
}

export async function endSession(token: string | undefined) {
  if (!token) return;
  await sql`DELETE FROM push_subscriptions WHERE session_id = ${hash(token)}`;
  await sql`DELETE FROM sessions WHERE id = ${hash(token)}`;
}

export async function endOtherSessions(userId: string, keep: string | undefined) {
  const kept = keep ? hash(keep) : "";
  await sql`DELETE FROM push_subscriptions WHERE user_id = ${userId} AND session_id IS DISTINCT FROM ${kept}`;
  await sql`DELETE FROM sessions WHERE user_id = ${userId} AND id <> ${kept}`;
}
