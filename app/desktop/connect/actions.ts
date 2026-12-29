"use server";

import { revalidatePath } from "next/cache";
import { requireUserId } from "@/lib/session";
import { issueToken, TokenError } from "@/lib/tokens";
import { deviceName } from "./device";

export type ConnectResult = { id?: number; token?: string; user?: string; error?: string };

export async function connectDesktop(device: string, previous?: number): Promise<ConnectResult> {
  const userId = await requireUserId();
  try {
    const replaces = Number.isSafeInteger(previous) ? previous : undefined;
    const { id, token } = await issueToken(userId, deviceName(device), replaces);
    revalidatePath("/connect");
    return { id, token, user: userId };
  } catch (error) {
    if (error instanceof TokenError) return { error: error.message };
    throw error;
  }
}
