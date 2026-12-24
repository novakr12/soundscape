"use client";

import { useEffect, useRef, useState } from "react";

export function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="app-toggle">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} /> {label}
    </label>
  );
}

export function DiscordForm({ saved, onSave }: { saved: string | null; onSave: (id: string) => void }) {
  const [discordId, setDiscordId] = useState(saved ?? "");
  const typing = useRef(false);

  useEffect(() => {
    if (!typing.current) setDiscordId(saved ?? "");
  }, [saved]);

  return (
    <>
      <form
        className="app-row app-field-row"
        onSubmit={(event) => {
          event.preventDefault();
          typing.current = false;
          onSave(discordId);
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
  );
}
