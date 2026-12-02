"use client";

import { useEffect, useState } from "react";
import { BRIDGE_EVENTS } from "@/lib/app-bridge";
import { ANDROID_EVENT, readAndroidApp } from "@/lib/app-downloads";
import { APP_SETTINGS_EVENT, readAndroidPush, readAppPush } from "@/lib/app-settings";

const VERSION = /^\d+\.\d+\.\d+$/;

type AppWindow = Window & {
  soundscapeDesktopVersion?: unknown;
  soundscapeAndroid?: unknown;
  soundscapeAppSettings?: unknown;
};

export function desktopVersion(value: unknown) {
  return typeof value === "string" && VERSION.test(value) ? value : null;
}

export function footerAppLabel({
  desktop,
  android,
  settings,
}: {
  desktop?: unknown;
  android?: unknown;
  settings?: unknown;
}) {
  const desktopVer = desktopVersion(desktop);
  if (desktopVer) return `Soundscape Desktop ${desktopVer}`;

  const phone = readAndroidApp(android);
  const androidAppVer = phone ? desktopVersion(phone.version) : null;
  if (androidAppVer) return `Soundscape Android ${androidAppVer}`;

  const androidSettings = readAndroidPush(settings);
  const androidSettingsVer = androidSettings ? desktopVersion(androidSettings.settings.version) : null;
  if (androidSettingsVer) return `Soundscape Android ${androidSettingsVer}`;

  const desktopSettings = readAppPush(settings);
  const desktopSettingsVer = desktopSettings ? desktopVersion(desktopSettings.settings.version) : null;
  if (desktopSettingsVer) return `Soundscape Desktop ${desktopSettingsVer}`;

  return null;
}

export function useDesktopVersion() {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    const view = window as AppWindow;
    const update = () => setVersion(desktopVersion(view.soundscapeDesktopVersion));
    update();
    window.addEventListener(BRIDGE_EVENTS.desktopReady, update);
    return () => window.removeEventListener(BRIDGE_EVENTS.desktopReady, update);
  }, []);
  return version;
}

export function FooterAppVersion() {
  const [label, setLabel] = useState<string | null>(null);
  useEffect(() => {
    const view = window as AppWindow;
    let android = view.soundscapeAndroid;
    let settings = view.soundscapeAppSettings;
    const update = () => {
      setLabel(
        footerAppLabel({
          desktop: view.soundscapeDesktopVersion,
          android,
          settings,
        }),
      );
    };
    update();
    const onReady = () => update();
    const onAndroid = (event: Event) => {
      android = (event as CustomEvent<unknown>).detail ?? view.soundscapeAndroid;
      update();
    };
    const onSettings = (event: Event) => {
      settings = (event as CustomEvent<unknown>).detail ?? view.soundscapeAppSettings;
      update();
    };
    window.addEventListener(BRIDGE_EVENTS.desktopReady, onReady);
    window.addEventListener(ANDROID_EVENT, onAndroid);
    window.addEventListener(APP_SETTINGS_EVENT, onSettings);
    return () => {
      window.removeEventListener(BRIDGE_EVENTS.desktopReady, onReady);
      window.removeEventListener(ANDROID_EVENT, onAndroid);
      window.removeEventListener(APP_SETTINGS_EVENT, onSettings);
    };
  }, []);
  if (!label) return null;
  return (
    <>
      {" · "}
      <span>{label}</span>
    </>
  );
}

export default function AppVersion() {
  const version = useDesktopVersion();
  if (!version) return null;
  return (
    <span className="app-version" title={`Soundscape Desktop ${version}`}>
      v{version}
    </span>
  );
}
