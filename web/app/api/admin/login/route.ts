import {
  ADMIN_COOKIE,
  adminConfigured,
  adminCookieValue,
  adminCredentialsMatch,
  clientIp,
  recordFailure,
  tooManyFailures,
} from "@/lib/accounts";

export const dynamic = "force-dynamic";

/** The admin signs in with ADMIN_USERNAME and ADMIN_PASSWORD; a signed cookie keeps the session for a week. */
export async function POST(req: Request) {
  if (!adminConfigured()) return Response.json({ error: "לא הוגדרו ADMIN_USERNAME ו-ADMIN_PASSWORD בשרת." }, { status: 400 });
  const body = (await req.json().catch(() => ({}))) as { username?: unknown; password?: unknown };
  const username = String(body.username ?? "");
  const password = typeof body.password === "string" ? body.password : "";
  const ip = clientIp(req);
  if (await tooManyFailures("#admin", ip)) return Response.json({ error: "יותר מדי ניסיונות. נסו שוב בעוד רבע שעה." }, { status: 400 });
  if (!adminCredentialsMatch(username, password)) {
    await recordFailure("#admin", ip);
    return Response.json({ error: "שם המשתמש או הסיסמה שגויים." }, { status: 400 });
  }
  const { value, maxAge } = adminCookieValue();
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return Response.json(
    { ok: true },
    { headers: { "Set-Cookie": `${ADMIN_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`, "Cache-Control": "no-store" } },
  );
}
