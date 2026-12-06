"use client";

import { useTransition } from "react";
import { useConfirm } from "@/components/confirm-dialog";
import { revokeDeviceToken } from "./actions";

export default function RevokeButton({ id, name }: { id: number; name: string }) {
  const [confirm, dialog] = useConfirm();
  const [pending, startTransition] = useTransition();

  async function onRevoke() {
    const ok = await confirm(`Revoke the token "${name}"?`, {
      message: "Apps that use it stop sending plays.",
      confirmLabel: "Revoke",
    });
    if (!ok) return;
    const formData = new FormData();
    formData.set("id", String(id));
    startTransition(async () => {
      await revokeDeviceToken(formData);
    });
  }

  return (
    <>
      <button type="button" aria-label={`Revoke ${name}`} disabled={pending} onClick={onRevoke}>
        {pending ? "Revoking…" : "Revoke"}
      </button>
      {dialog}
    </>
  );
}
