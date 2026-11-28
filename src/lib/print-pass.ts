// src/lib/print-pass.ts
// A short-lived, single-purpose pass the SERVER gives itself to render the A4 summary of one camp
// (signed reports only) when building PDFs for a client's secure download link — the client has no
// login. 5 minutes, one camp, print page only. Never handed to a browser outside the server.
import { SignJWT, jwtVerify } from "jose";
import { getJwtSecretKey } from "@/lib/env";

export const PRINT_PASS_COOKIE = "ohc_print";

export async function createPrintPass(campId: string): Promise<string> {
  return new SignJWT({ scope: "print-summary", campId })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(getJwtSecretKey());
}

/** The camp this pass is for, or null if missing / expired / not a print pass. */
export async function verifyPrintPass(token: string | undefined | null): Promise<string | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, getJwtSecretKey(), { algorithms: ["HS256"] });
    return payload.scope === "print-summary" && typeof payload.campId === "string" ? payload.campId : null;
  } catch {
    return null;
  }
}
