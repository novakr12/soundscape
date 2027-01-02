"use client";

import { useState } from "react";
import { connectDesktop } from "./actions";

function savedToken(key: string) {
  try {
    return Number(window.localStorage.getItem(key)) || undefined;
  } catch {
    return undefined;
  }
}

function saveToken(key: string, id: number) {
  try {
    window.localStorage.setItem(key, String(id));
  } catch {}
}

export default function ConnectButton({ device }: { device: string }) {
  const [state, setState] = useState<{ busy?: boolean; error?: string; sent?: boolean }>({});

  async function connect() {
    setState({ busy: true });
    const key = `soundscape-connect:${device}`;
    try {
      const result = await connectDesktop(device, savedToken(key));
      if (!result.token || !result.user) return setState({ error: result.error ?? "Something went wrong." });
      if (result.id) saveToken(key, result.id);
      const params = new URLSearchParams({ token: result.token, user: result.user });
      window.location.replace(`/desktop/connected#${params}`);
      setState({ sent: true });
    } catch {
      setState({ error: "Could not reach Soundscape. Try again." });
    }
  }

  return (
    <div className="stack">
      <button type="button" onClick={connect} disabled={state.busy || state.sent}>
        {state.busy ? "Connecting…" : "Connect"}
      </button>
      {state.error && <p className="error">{state.error}</p>}
      {state.sent && (
        <p className="muted">
          Connected. If this page stays open, you opened it in a browser instead of the desktop app; you can revoke the
          new token on the Connect page.
        </p>
      )}
    </div>
  );
}
