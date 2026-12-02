// src/app/page.tsx
// The main address (owner 02-12-2026: the very first placeholder page must not show any more).
// Signed in -> straight to the person's own home screen; otherwise -> the login page. Nothing else here.
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/authz";
import { landingPathForRole } from "@/lib/policy";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = await getCurrentUser().catch(() => null);
  redirect(user ? landingPathForRole(user.role) : "/login");
}
