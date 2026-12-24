"use server";

import { redirect } from "next/navigation";
import { clientAddress } from "@/lib/client-address";
import { clearLoginAttempt, takeLoginAttempt } from "@/lib/live";
import { safeNext } from "@/lib/safe-next";
import { logIn } from "@/lib/session";
import { verifyPassword } from "@/lib/users";

export type LoginState = {
  username?: string;
  error?: string;
};

export async function login(_previous: LoginState, formData: FormData): Promise<LoginState> {
  const username = String(formData.get("username") ?? "")
    .trim()
    .toLowerCase();
  const password = String(formData.get("password") ?? "");
  if (!username || !password) return { username, error: "Wrong username or password." };

  const address = await clientAddress();
  if (!(await takeLoginAttempt(username, address))) {
    return { username, error: "Too many failed attempts. Try again in 15 minutes." };
  }
  if (!(await verifyPassword(username, password))) return { username, error: "Wrong username or password." };
  await clearLoginAttempt(username, address);
  await logIn(username);
  redirect(safeNext(formData.get("next")));
}
