import "server-only";
import { eq, schema } from "@life-crm/db";
import { db } from "@/lib/db";
import { hashDavPassword } from "./passwords";

const { davPasswords, user } = schema;

export interface DavUser {
  id: string;
  name: string;
  email: string;
  tenantId: string;
}

/** Basic auth with your email and an app password from Settings. */
export async function authenticate(request: Request): Promise<DavUser | null> {
  const header = request.headers.get("authorization");
  if (!header?.toLowerCase().startsWith("basic ")) return null;
  const decoded = Buffer.from(header.slice(6).trim(), "base64").toString("utf8");
  const colon = decoded.indexOf(":");
  if (colon < 0) return null;
  const username = decoded.slice(0, colon).trim().toLowerCase();
  const password = decoded.slice(colon + 1);
  if (!password || password.length > 200) return null;
  const [row] = await db
    .select({ passwordId: davPasswords.id, lastUsedAt: davPasswords.lastUsedAt, id: user.id, name: user.name, email: user.email, tenantId: user.tenantId })
    .from(davPasswords)
    .innerJoin(user, eq(user.id, davPasswords.userId))
    .where(eq(davPasswords.tokenHash, hashDavPassword(password)));
  if (!row?.tenantId || row.email.toLowerCase() !== username) return null;
  if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 10 * 60_000) {
    await db.update(davPasswords).set({ lastUsedAt: new Date() }).where(eq(davPasswords.id, row.passwordId));
  }
  return { id: row.id, name: row.name, email: row.email, tenantId: row.tenantId };
}
