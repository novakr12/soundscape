"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

export default function ServiceWorker() {
  const router = useRouter();

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const { serviceWorker } = navigator;
    if (navigator.userAgent.includes("SoundscapeAndroid/")) {
      serviceWorker
        .getRegistration("/")
        .then((registration) => registration?.unregister())
        .catch(() => {});
      return;
    }
    serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
    const opened = (event: MessageEvent) => {
      const url = event.data?.open;
      const { origin } = window.location;
      if (typeof url !== "string" || !url.startsWith(`${origin}/`)) return;
      event.ports[0]?.postMessage(true);
      router.push(url.slice(origin.length));
    };
    serviceWorker.addEventListener("message", opened);
    return () => serviceWorker.removeEventListener("message", opened);
  }, [router]);

  useEffect(() => {
    const syncVisibility = () => {
      document.body.classList.toggle("page-hidden", document.hidden);
    };
    syncVisibility();
    document.addEventListener("visibilitychange", syncVisibility);
    return () => {
      document.removeEventListener("visibilitychange", syncVisibility);
      document.body.classList.remove("page-hidden");
    };
  }, []);
  return null;
}
