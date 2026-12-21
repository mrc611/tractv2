import { cookies } from "next/headers";
import { createHash } from "node:crypto";
import type { Snapshot } from "./types";

export { ApiError } from "./server-errors";

const API_BASE = process.env.API_BASE_URL || "http://127.0.0.1:8080";

export function digest(s: string) {
  return createHash("sha256").update(s).digest("hex");
}

export async function fetchSnapshot(): Promise<Snapshot | null> {
  try {
    const cookieStore = await cookies();
    const cookieHeader = cookieStore
      .getAll()
      .map((c) => `${c.name}=${c.value}`)
      .join("; ");
    const res = await fetch(`${API_BASE}/api/tract`, {
      headers: { cookie: cookieHeader },
      cache: "no-store",
    });
    if (!res.ok) return null;
    return (await res.json()) as Snapshot;
  } catch {
    return null;
  }
}

export async function currentUser() {
  const snap = await fetchSnapshot();
  return snap?.me ?? null;
}

export async function snapshot() {
  return fetchSnapshot();
}
