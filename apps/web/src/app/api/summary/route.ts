import { eq, schema, withTenant } from "@life-crm/db";
import { NextResponse, type NextRequest } from "next/server";
import { dashboardSummary } from "@/lib/data/summary";
import { authenticate } from "@/lib/dav/auth";
import { db } from "@/lib/db";

const { user } = schema;
const headers = { "Cache-Control": "no-store" };

/** Read-only summary for a home dashboard. Signs in like CardDAV: your email and an app password. */
export async function GET(request: NextRequest) {
  const who = await authenticate(request);
  if (!who) {
    return NextResponse.json(
      { error: "Sign in with your email and an app password from Settings." },
      { status: 401, headers: { ...headers, "WWW-Authenticate": 'Basic realm="life-crm", charset="UTF-8"' } },
    );
  }
  const asked = Number(request.nextUrl.searchParams.get("days") ?? 14);
  const days = Number.isInteger(asked) ? Math.min(60, Math.max(1, asked)) : 14;
  const [prefs] = await db.select({ timeZone: user.timeZone }).from(user).where(eq(user.id, who.id));
  const summary = await withTenant(db, who.tenantId, (tx) => dashboardSummary(tx, who.id, prefs!.timeZone, days));
  return NextResponse.json(summary, { headers });
}
