"use client";

import { useLiveRefresh } from "./use-live-refresh";

const FALLBACK_SECONDS = 60;
const FEED_EVENTS = ["listening"] as const;

export default function FeedUpdates({ users }: { users: string[] }) {
  const following = new Set(users);

  useLiveRefresh("/api/live", {
    fallbackSeconds: FALLBACK_SECONDS,
    events: FEED_EVENTS,
    onMessage: (event) => {
      const { userId } = JSON.parse(event.data);
      return Boolean(userId && following.has(userId));
    },
  });

  return null;
}
