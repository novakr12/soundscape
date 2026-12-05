"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { idleNative, type NativePort, nativeDevice, nativePort, watchNativeBridge } from "@/lib/app-bridge";
import { type AppView, type Device, givenDevice } from "@/lib/devices";

export function useNativePort(onStartedPlaying: () => void) {
  const [native, setNative] = useState<Device | null>(null);
  const port = useRef<NativePort | null>(null);
  const nativeRef = useRef<Device | null>(null);
  nativeRef.current = native;
  const started = useRef(onStartedPlaying);
  started.current = onStartedPlaying;

  useEffect(() => {
    const attach = () => {
      if (port.current) return;
      const found = nativePort(window);
      if (!found) return;
      port.current = found;
      setNative(idleNative(givenDevice(window as Window & AppView), Date.now()));
      window.soundscapeNativeReport = (value) => {
        const device = nativeDevice(value, Date.now());
        if (!device) return;
        if (device.state.playing && !nativeRef.current?.state.playing) started.current();
        setNative(device);
      };
      try {
        found.postMessage(JSON.stringify({ do: "hello" }));
      } catch {
        port.current = null;
        setNative(null);
      }
    };
    const stop = watchNativeBridge(attach);
    return () => {
      stop();
      delete window.soundscapeNativeReport;
      port.current = null;
    };
  }, []);

  const tellNative = useCallback((message: unknown) => {
    const channel = port.current;
    if (!channel) return false;
    try {
      channel.postMessage(JSON.stringify(message));
      return true;
    } catch {
      port.current = null;
      nativeRef.current = null;
      setNative(null);
      return false;
    }
  }, []);

  return { native, nativeRef, port, tellNative };
}
