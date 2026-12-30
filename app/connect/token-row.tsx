"use client";

import { useState, useTransition } from "react";
import { renameDeviceToken } from "./actions";
import RevokeButton from "./revoke-button";

type Props = {
  id: number;
  name: string;
  hint: string;
  created: string;
  lastUsed: string | null;
  lastUsedBy?: string;
};

export default function TokenRow({ id, name, hint, created, lastUsed, lastUsedBy }: Props) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const trimmed = draft.replace(/\s+/g, " ").trim();

  function startEdit() {
    setDraft(name);
    setError(null);
    setEditing(true);
  }

  function cancel() {
    setEditing(false);
    setDraft(name);
    setError(null);
  }

  function save() {
    if (trimmed === name) return cancel();
    if (!trimmed) return;
    startTransition(async () => {
      const problem = await renameDeviceToken(id, draft);
      setError(problem);
      if (!problem) setEditing(false);
    });
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") save();
    if (event.key === "Escape") cancel();
  }

  return (
    <tr>
      {editing ? (
        <td>
          <input
            aria-label="Token name"
            value={draft}
            maxLength={60}
            autoFocus
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
          />
        </td>
      ) : (
        <td>
          {name}
          {hint && <small className="muted"> · ends in {hint}</small>}
        </td>
      )}
      <td className="muted">{created}</td>
      <td>
        {lastUsed ?? <span className="muted">Never</span>}
        {lastUsedBy && <small className="muted user-agent">{lastUsedBy}</small>}
      </td>
      <td className="row-actions">
        {editing ? (
          <>
            <button type="button" onClick={save} disabled={pending || !draft.trim()}>
              Save
            </button>
            <button type="button" onClick={cancel} disabled={pending}>
              Cancel
            </button>
          </>
        ) : (
          <>
            <button type="button" aria-label={`Rename ${name}`} disabled={pending} onClick={startEdit}>
              Rename
            </button>
            <RevokeButton id={id} name={name} />
          </>
        )}
        {error && <small className="error row-error">{error}</small>}
      </td>
    </tr>
  );
}
