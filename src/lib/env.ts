// src/lib/env.ts
// Fail-closed access to security-critical environment variables.
// There is deliberately NO fallback secret: a missing/weak JWT_SECRET stops the app.

const MIN_JWT_SECRET_LENGTH = 32;

let cachedKey: Uint8Array | null = null;

export function getJwtSecretKey(): Uint8Array {
  if (cachedKey) return cachedKey;
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < MIN_JWT_SECRET_LENGTH) {
    throw new Error(
      `JWT_SECRET is missing or shorter than ${MIN_JWT_SECRET_LENGTH} characters. ` +
        "Set a strong random value in the environment; the application will not start without it."
    );
  }
  cachedKey = new TextEncoder().encode(secret);
  return cachedKey;
}
