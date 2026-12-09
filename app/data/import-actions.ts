"use server";
import { revalidatePath } from "next/cache";
import { db, withBusiness } from "@/lib/db";
import { getBusiness, getSessionUser } from "@/lib/context";
import { preview, runImport } from "@/lib/import/run";
import { reconcileFile } from "@/lib/reconcile";

const MAX = 15 * 1024 * 1024;

export async function previewAction(kind: string, text: string, mapping?: Record<string, string | null>) {
  await getSessionUser();
  if (text.length > MAX) throw new Error("File too large (15 MB max) — split it by date range.");
  const p = preview(kind, text, mapping);
  return JSON.parse(JSON.stringify(p));
}

export async function commitAction(kind: string, text: string, mapping: Record<string, string | null>, fileName: string) {
  const uid = await getSessionUser(); const b = await getBusiness();
  if (b.role === "viewer") throw new Error("Read-only access");
  if (text.length > MAX) throw new Error("File too large");
  const [u] = await db()`select coalesce(display_name, email) as who from app_users where id = ${uid}`;
  const res = await withBusiness(db(), uid, b.id, (tx) => runImport(tx, b.id, u.who as string, kind, { text, mapping, fileName }));
  revalidatePath("/", "layout");
  return res;
}

export async function reconcileAction(kind: string, text: string, start: string, end: string) {
  const uid = await getSessionUser(); const b = await getBusiness();
  const r = await withBusiness(db(), uid, b.id, (tx) => reconcileFile(tx, b.id, kind, text, { start, end }));
  return JSON.parse(JSON.stringify(r));
}
