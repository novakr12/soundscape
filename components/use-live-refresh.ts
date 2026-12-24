"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { openLiveSource } from "@/lib/live-source";

type UseLiveRefreshOptions = {
  fallbackSeconds: number;
  events?: readonly string[];
  onMessage?: (event: MessageEvent) => boolean | undefined;
  onOpen?: () => void;
  onError?: () => void;
};

export function useLiveRefresh(
  url: string,
  { fallbackSeconds, events = [], onMessage, onOpen, onError }: UseLiveRefreshOptions,
) {
  const router = useRouter();
  const eventsKey = events.join("\0");
  const listenMessage = onMessage !== undefined;
  const handlersRef = useRef({ onMessage, onOpen, onError });
  handlersRef.current = { onMessage, onOpen, onError };

  useEffect(() => {
    let pending: ReturnType<typeof setTimeout> | undefined;
    let missed = false;
    const refreshSoon = () => {
      if (document.hidden) {
        missed = true;
        return;
      }
      missed = false;
      if (pending) return;
      pending = setTimeout(() => {
        pending = undefined;
        router.refresh();
      }, 300);
    };

    const live = openLiveSource(url, (source) => {
      source.onopen = () => handlersRef.current.onOpen?.();
      source.onerror = () => handlersRef.current.onError?.();
      if (listenMessage) {
        source.onmessage = (event) => {
          if (handlersRef.current.onMessage?.(event) !== false) refreshSoon();
        };
      }
      const eventNames = eventsKey ? eventsKey.split("\0") : [];
      for (const name of eventNames) {
        source.addEventListener(name, refreshSoon);
      }
    });

    const onVisibility = () => {
      if (!document.hidden && (missed || !live.isOpen())) {
        refreshSoon();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    const fallback = setInterval(() => {
      if (!document.hidden && !live.isOpen()) router.refresh();
    }, fallbackSeconds * 1000);

    return () => {
      live.close();
      clearInterval(fallback);
      clearTimeout(pending);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [router, url, fallbackSeconds, eventsKey, listenMessage]);
}
