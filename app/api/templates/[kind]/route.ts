// Downloadable CSV template (headers + one example row) for each import.
import { kindByKey } from "@/lib/import/kinds";
import { toCsv } from "@/lib/records";

export async function GET(_: Request, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  const k = kindByKey(kind);
  if (!k) return new Response("Unknown template", { status: 404 });
  const cols = k.fields.map((f) => f.label);
  const rows = k.example.map((e) => cols.map((c) => e[c] ?? ""));
  return new Response(toCsv(cols, rows) + "\n", { headers: { "Content-Type": "text/csv", "Content-Disposition": `attachment; filename="${kind}_template.csv"` } });
}
