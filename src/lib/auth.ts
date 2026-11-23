// src/lib/auth.ts
// Session cookie creation & signature verification. NOTE: a valid signature alone is
// not sufficient authorization — server actions must call requireUser() (src/lib/authz.ts),
// which re-validates the user row (active, current role, token version) on every call.
import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { getJwtSecretKey } from "@/lib/env";

export const SESSION_COOKIE = "ohc_session";
const SESSION_HOURS = 8;

export interface UserSession {
  userId: string;
  name: string;
  email: string;
  role: string;
  assignedClientId?: string | null;
  /** users.token_version at login time; a mismatch revokes the session. */
  tv: number;
}

export async function createSession(user: UserSession) {
  const token = await new SignJWT({ ...user })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.userId)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_HOURS}h`)
    .sign(getJwtSecretKey());

  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * SESSION_HOURS,
  });

  return token;
}

/** Verifies the cookie signature/expiry only. Use requireUser() for authorization. */
export async function getSession(): Promise<UserSession | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  if (!token) return null;

  try {
    const { payload } = await jwtVerify(token, getJwtSecretKey(), { algorithms: ["HS256"] });
    if (typeof payload.userId !== "string" || typeof payload.role !== "string") return null;
    return {
      userId: payload.userId,
      name: String(payload.name ?? ""),
      email: String(payload.email ?? ""),
      role: payload.role,
      assignedClientId: (payload.assignedClientId as string | null | undefined) ?? null,
      tv: typeof payload.tv === "number" ? payload.tv : -1,
    };
  } catch {
    return null;
  }
}

export async function destroySession() {
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIE);
}
