"use client";

import { useEffect, useRef, useState } from "react";
import {
  type AndroidCommand,
  type AndroidOption,
  type AndroidPush,
  type AndroidQuality,
  checkAppUpdateFallback,
  SOUND_QUALITIES,
  soundQualityLabel,
  type UpdateStatus,
} from "@/lib/app-settings";

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className="app-toggle">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} /> {label}
    </label>
  );
}

function QualitySelect({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="setting-select">
      <span>{label}</span>
      <select value={value} onChange={(event) => onChange(Number(event.target.value))}>
        {SOUND_QUALITIES.map((bitRate) => (
          <option key={bitRate} value={bitRate}>
            {soundQualityLabel(bitRate)}
          </option>
        ))}
      </select>
    </label>
  );
}

export default function AndroidSettings({
  pushed,
  message,
  send,
  change,
}: {
  pushed: AndroidPush;
  message: string | null;
  send: (command: AndroidCommand) => void;
  change: (values: Partial<AndroidPush["settings"]>) => void;
}) {
  const settings = pushed.settings;
  const [discordId, setDiscordId] = useState(settings.discord_app_id ?? "");
  const [fallbackUpdate, setFallbackUpdate] = useState<{ status: UpdateStatus | null; update: string | null }>({
    status: null,
    update: null,
  });
  const typing = useRef(false);

  useEffect(() => {
    if (!typing.current) setDiscordId(settings.discord_app_id ?? "");
  }, [settings.discord_app_id]);

  const option = (name: AndroidOption) => (value: boolean) => {
    send({ do: "option", name, value });
    change({ [name]: value });
  };

  const quality = (name: AndroidQuality) => (value: number) => {
    send({ do: "quality", name, value });
    change({ [name]: value });
  };

  const effectiveUpdate = settings.update ?? (settings.update_check_known ? null : fallbackUpdate.update);
  const effectiveUpdateStatus = settings.update_check_known
    ? settings.update_status
    : settings.update
      ? "available"
      : fallbackUpdate.status;

  return (
    <section id="this-app" className="app-settings">
      <h2>This app</h2>
      <div className="app-row">
        <span>
          Soundscape Android v{settings.version}
          {effectiveUpdateStatus === "checking"
            ? " · Checking for updates…"
            : effectiveUpdate
              ? ` · Version ${effectiveUpdate} is out.`
              : effectiveUpdateStatus === "up-to-date"
                ? " · You're up to date."
                : effectiveUpdateStatus === "error"
                  ? " · Couldn't check for updates."
                  : ""}
        </span>
        <span className="app-buttons">
          {effectiveUpdate && (
            <button
              type="button"
              onClick={() => {
                if (settings.extras) {
                  send({ do: "download-update" });
                } else {
                  window.open(
                    "https://github.com/novakr12/soundscape-android/releases/latest",
                    "_blank",
                    "noopener,noreferrer",
                  );
                }
              }}
            >
              Download
            </button>
          )}
          <button
            type="button"
            className="secondary"
            disabled={effectiveUpdateStatus === "checking"}
            onClick={() => {
              if (settings.update_check_known) {
                send({ do: "check-update" });
                return;
              }
              setFallbackUpdate({ status: "checking", update: null });
              void checkAppUpdateFallback("android", settings.version).then((result) => setFallbackUpdate(result));
            }}
          >
            {effectiveUpdateStatus === "checking" ? "Checking…" : "Check for updates"}
          </button>
        </span>
      </div>
      {settings.extras && (
        <Toggle
          label="Tell me when a new version of the app is out"
          checked={settings.update_notice}
          onChange={option("update_notice")}
        />
      )}

      <h2>Connection</h2>
      {settings.connected ? (
        <p>
          Connected as <strong>{settings.user}</strong>.
        </p>
      ) : (
        <p className="muted">Not connected.</p>
      )}
      <div className="app-row app-buttons">
        {settings.connected ? (
          <button type="button" className="secondary" onClick={() => send({ do: "disconnect" })}>
            Disconnect
          </button>
        ) : (
          <button type="button" onClick={() => send({ do: "connect" })}>
            Connect this app
          </button>
        )}
        <button type="button" className="secondary" onClick={() => send({ do: "change-server" })}>
          Change server…
        </button>
      </div>

      <h2>Playback</h2>
      <Toggle
        label="Keep the music playing with Android's own player"
        checked={settings.background_playback}
        onChange={option("background_playback")}
      />
      {settings.mobile_quality !== null && (
        <>
          <QualitySelect
            label="Quality on mobile data"
            value={settings.mobile_quality}
            onChange={quality("mobile_quality")}
          />
          <p className="muted">Wi-Fi always plays the original. Songs that are already small stay as they are.</p>
        </>
      )}
      {!settings.connected && <p className="muted">Connect the app first.</p>}

      <h2>Downloads</h2>
      <div className="app-row">
        <span className="muted">{settings.downloads ?? "Nothing downloaded yet."}</span>
        <button type="button" className="secondary" onClick={() => send({ do: "open-downloads" })}>
          Manage downloads
        </button>
      </div>
      <Toggle
        label="Download only on Wi-Fi"
        checked={settings.downloads_wifi_only}
        onChange={option("downloads_wifi_only")}
      />
      {settings.download_quality !== null && (
        <QualitySelect
          label="Quality of new downloads"
          value={settings.download_quality}
          onChange={quality("download_quality")}
        />
      )}

      <h2>Notifications</h2>
      <Toggle
        label="Show new followers, leaderboard passes, milestones and new releases"
        checked={settings.notifications}
        onChange={option("notifications")}
      />
      {settings.notifications && !settings.notifications_allowed && (
        <div className="app-row">
          <span className="muted">Android isn't allowing Soundscape to show notifications.</span>
          <button type="button" className="secondary" onClick={() => send({ do: "notification-settings" })}>
            Open Android settings
          </button>
        </div>
      )}
      {settings.extras && (
        <>
          <Toggle
            label="Your week in music, on Monday"
            checked={settings.weekly_recap}
            onChange={option("weekly_recap")}
          />
          <Toggle
            label="Remind me at 9 pm when my streak is about to end"
            checked={settings.streak_reminder}
            onChange={option("streak_reminder")}
          />
        </>
      )}
      {!settings.connected && <p className="muted">Connect the app first.</p>}

      {settings.discord_known && (
        <>
          <h2>Discord</h2>
          <Toggle
            label="Show what I'm playing in my Discord status"
            checked={settings.discord}
            onChange={option("discord")}
          />
          <form
            className="app-row app-field-row"
            onSubmit={(event) => {
              event.preventDefault();
              typing.current = false;
              send({ do: "discord-app", id: discordId });
            }}
          >
            <label className="app-field">
              Discord application ID
              <input
                value={discordId}
                inputMode="numeric"
                autoComplete="off"
                spellCheck={false}
                placeholder="1234567890123456789"
                onFocus={() => {
                  typing.current = true;
                }}
                onBlur={() => {
                  typing.current = false;
                }}
                onChange={(event) => setDiscordId(event.target.value)}
              />
            </label>
            <button type="submit" className="secondary">
              Save
            </button>
          </form>
          <p className="muted">Create an app at discord.com/developers/applications and paste its Application ID.</p>
        </>
      )}

      {message && (
        <p className="error" role="alert">
          {message}
        </p>
      )}
    </section>
  );
}
