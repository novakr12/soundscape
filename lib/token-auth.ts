import { currentSessionToken, currentUserId } from "./session";
import { isSessionValid } from "./sessions";
import { isAuthorizationValid, userForAuthorization } from "./tokens";

export function tokenUser(request: Request) {
  return userForAuthorization(request.headers.get("authorization"), request.headers.get("user-agent"));
}

export function unauthorized() {
  return Response.json({ error: "Invalid authorization token." }, { status: 401 });
}

export async function sessionOrTokenUser(request: Request) {
  return (await currentUserId()) ?? (request.headers.get("authorization") ? await tokenUser(request) : null);
}

export async function sessionOrTokenAuth(
  request: Request,
): Promise<{ userId: string; isStillValid: () => Promise<boolean> } | null> {
  const sessionToken = await currentSessionToken();
  const sessionUserId = await currentUserId();
  if (sessionUserId && sessionToken) {
    return { userId: sessionUserId, isStillValid: () => isSessionValid(sessionToken, sessionUserId) };
  }
  const authorization = request.headers.get("authorization");
  if (!authorization) return null;
  const userId = await tokenUser(request);
  if (!userId) return null;
  return { userId, isStillValid: () => isAuthorizationValid(authorization, userId) };
}
