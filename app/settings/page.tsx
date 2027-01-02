import { revalidatePath } from "next/cache";
import Link from "next/link";
import { isPrivate, setPrivate } from "@/lib/privacy";
import { pushDeviceCount, vapidKeys } from "@/lib/push";
import { requireUserId } from "@/lib/session";
import { INVITE_DAYS, signupMode } from "@/lib/signups";
import AccentSettings from "./accent-settings";
import AppSettings from "./app-settings";
import ChangePasswordForm from "./change-password-form";
import DeleteAccountForm from "./delete-account-form";
import DeleteHistoryForm from "./delete-history-form";
import InviteForm from "./invite-form";
import NowPlayingShare from "./now-playing-share";
import PlayerSettings from "./player-settings";
import PushSettings from "./push-settings";
import ThemeSettings from "./theme-settings";

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ password?: string }> }) {
  const userId = await requireUserId();
  const { password } = await searchParams;
  const [hidden, keys, devices] = await Promise.all([isPrivate(userId), vapidKeys(), pushDeviceCount(userId)]);

  async function updatePrivacy(formData: FormData) {
    "use server";
    const user = await requireUserId();
    await setPrivate(user, formData.get("private") === "1");
    revalidatePath("/settings");
  }

  return (
    <div className="settings-page">
      <h1>Settings</h1>

      <section>
        <h2>Privacy</h2>
        <p>
          Your profile is <strong>{hidden ? "private" : "public"}</strong>.{" "}
          <Link href={`/u/${userId}`}>View your profile</Link>
        </p>
        <form action={updatePrivacy}>
          <input type="hidden" name="private" value={hidden ? "0" : "1"} />
          <button type="submit">{hidden ? "Make profile public" : "Make profile private"}</button>
        </form>
      </section>

      <section>
        <h2>Theme</h2>
        <ThemeSettings />
      </section>

      <section>
        <h2>Accent color</h2>
        <AccentSettings />
      </section>

      <section>
        <h2>Player</h2>
        <PlayerSettings />
      </section>

      <section>
        <h2>Notifications</h2>
        <PushSettings publicKey={keys.publicKey} devices={devices} />
      </section>

      <section>
        <h2>Now playing image</h2>
        {hidden && <p className="muted">Your profile is private.</p>}
        <NowPlayingShare username={userId} />
      </section>

      {signupMode() === "invite" && (
        <section>
          <h2>Invite a friend</h2>
          <InviteForm days={INVITE_DAYS} />
        </section>
      )}

      <section>
        <h2>Password</h2>
        <ChangePasswordForm changed={password === "changed"} />
      </section>

      <section className="danger-zone">
        <h2>Delete listening history</h2>
        <p className="muted">
          Permanently removes all plays and stats. To delete individual plays, use the{" "}
          <Link href="/history">History</Link> page.
        </p>
        <DeleteHistoryForm />
      </section>

      <section className="danger-zone">
        <h2>Delete account</h2>
        <p className="muted">
          Permanently removes your account and all data. You can <Link href="/export">export your plays</Link> first.
        </p>
        <DeleteAccountForm username={userId} />
      </section>

      <AppSettings />
    </div>
  );
}
