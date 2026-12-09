import { NextResponse, type NextRequest } from "next/server";
import { db, withBusiness } from "@/lib/db";
import { getBusiness, getSessionUser } from "@/lib/context";

export async function POST(req: NextRequest) {
  const uid = await getSessionUser(); const b = await getBusiness();
  const f = await req.formData();
  const name = String(f.get("name") ?? "").slice(0, 80); const path = String(f.get("path") ?? "/"); const query = String(f.get("query") ?? "");
  if (!name || !path.startsWith("/")) return NextResponse.json({ error: "bad request" }, { status: 400 });
  await withBusiness(db(), uid, b.id, (tx) => tx`insert into saved_views (business_id, user_id, name, path, query) values (${b.id}, ${uid}, ${name}, ${path}, ${query})`);
  return NextResponse.redirect(new URL(`${path}${query ? "?" + query : ""}`, req.url), 303);
}
