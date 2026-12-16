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

  // /vendor/ = open-source helper files copied at build time (e.g. the pdf.js reader); no data.
  if (pathname === "/login" || pathname.startsWith("/_next/") || pathname.startsWith("/vendor/") || PUBLIC_FILE.test(pathname)) {
    return NextResponse.next();
  }

  // Throws (fails closed) if JWT_SECRET is missing or weak.
  const secret = getJwtSecretKey();
  const token = request.cookies.get(SESSION_COOKIE)?.value;

  // Client's secure report link (no login): the page / download routes check the link token themselves.
  if (pathname.startsWith("/r/") || pathname.startsWith("/api/public/")) return NextResponse.next();
  // Camp servers (zero-internet camps) authenticate with the coordinator's login or their secret key.
  if (pathname.startsWith("/api/camp-sync/")) return NextResponse.next();
  // Billing CRM (Vyora CareOS) reads the company list; the route checks its HMAC signature (src/lib/crm-signature.ts).
  if (pathname.startsWith("/api/integration/crm/")) return NextResponse.next();
  // Camp server screen: the setup step runs before any staff login exists on the camp server
  // (its own actions require a Coordinator / Super Admin login once a camp is loaded).
  if (pathname === "/camp-server" && process.env.CAMP_SERVER === "1") return NextResponse.next();

  // The server's own 5-minute print pass (building PDFs for a report link): summary page only.
  const printPass = request.cookies.get("ohc_print")?.value;
  if (!token && printPass && pathname === "/print/summary") {
    try {
      const { payload } = await jwtVerify(printPass, secret, { algorithms: ["HS256"] });
      if (payload.scope === "print-summary") return NextResponse.next();
    } catch {
      /* fall through to the login redirect */
    }
  }

  // API routes (e.g. /api/files) enforce their own role/camp checks; middleware only requires
  // a valid session and answers 401 instead of redirecting.
  if (pathname.startsWith("/api/")) {
    if (!token) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
    try {
      await jwtVerify(token, secret, { algorithms: ["HS256"] });
      return NextResponse.next();
    } catch {
      return NextResponse.json({ error: "Session expired." }, { status: 401 });
    }
  }

  if (!token) {
    const loginUrl = new URL("/login", request.url);
    if (pathname !== "/") loginUrl.searchParams.set("redirect", pathname);
    return NextResponse.redirect(loginUrl);
  }

  try {
    const { payload } = await jwtVerify(token, secret, { algorithms: ["HS256"] });
    const role = typeof payload.role === "string" ? payload.role : "";

    // /downloads/ = staff tools (e.g. the Vyora Print phone app, owner 16-12-2026): any signed-in user.
    if (pathname.startsWith("/downloads/")) return NextResponse.next();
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
