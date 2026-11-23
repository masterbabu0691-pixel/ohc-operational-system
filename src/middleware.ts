// src/middleware.ts
// Page-routing convenience layer ONLY. Real authorization is enforced inside every
// server action (src/lib/authz.ts), because server actions can be POSTed to any route.
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { jwtVerify } from "jose";
import { getJwtSecretKey } from "@/lib/env";
import { canAccessPath, landingPathForRole } from "@/lib/policy";

const SESSION_COOKIE = "ohc_session";
const PUBLIC_FILE = /\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml|webmanifest|woff2?)$/i;

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (pathname === "/login" || pathname.startsWith("/_next/") || PUBLIC_FILE.test(pathname)) {
    return NextResponse.next();
  }

  // Throws (fails closed) if JWT_SECRET is missing or weak.
  const secret = getJwtSecretKey();
  const token = request.cookies.get(SESSION_COOKIE)?.value;

  if (!token) {
    const loginUrl = new URL("/login", request.url);
    if (pathname !== "/") loginUrl.searchParams.set("redirect", pathname);
    return NextResponse.redirect(loginUrl);
  }

  try {
    const { payload } = await jwtVerify(token, secret, { algorithms: ["HS256"] });
    const role = typeof payload.role === "string" ? payload.role : "";

    if (!canAccessPath(role, pathname)) {
      return NextResponse.redirect(new URL(landingPathForRole(role), request.url));
    }
    return NextResponse.next();
  } catch {
    const response = NextResponse.redirect(new URL("/login", request.url));
    response.cookies.delete(SESSION_COOKIE);
    return response;
  }
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
