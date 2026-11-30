// Browser-facing proxy to the Go API's /api/passes: the probe's last passes and what each found (Admin page only).
import { api, type PassLog } from "@/lib/api";
import { denyUnless } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET() {
  const denied = await denyUnless("admin");
  if (denied) return denied;
  try {
    return Response.json(await api<PassLog[]>("/api/passes?limit=10"), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return Response.json({ error: String((e as Error)?.message ?? e) }, { status: 502 });
  }
}
