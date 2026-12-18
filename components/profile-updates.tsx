"use client";

import { useLiveRefresh } from "./use-live-refresh";

const FALLBACK_SECONDS = 30;
const PROFILE_EVENTS = ["play", "listening"] as const;

export default function ProfileUpdates({ username }: { username: string }) {
  useLiveRefresh(`/api/live/${encodeURIComponent(username)}`, {
    fallbackSeconds: FALLBACK_SECONDS,
    events: PROFILE_EVENTS,
  });

  return null;
}
