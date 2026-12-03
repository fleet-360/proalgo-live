import { checkPassword, clientIp, issueToken, normUsername, orgName, recordFailure, tooManyFailures } from "@/lib/accounts";

export const dynamic = "force-dynamic";

const WRONG = "שם המשתמש או הסיסמה שגויים.";

/**
 * Sign-in from the desktop app: { username, password } → { token, username, orgName }.
 * Errors come back as 400 with a Hebrew sentence the app shows as is.
 */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { username?: unknown; password?: unknown };
  const username = normUsername(body.username);
  const password = typeof body.password === "string" ? body.password : "";
  if (!username || !password) return Response.json({ error: "צריך שם משתמש וסיסמה." }, { status: 400 });
  const ip = clientIp(req);
  if (await tooManyFailures(username, ip)) {
    return Response.json({ error: "יותר מדי ניסיונות. נסו שוב בעוד רבע שעה." }, { status: 400 });
  }
  const user = await checkPassword(username, password);
  if (!user) {
    await recordFailure(username, ip);
    return Response.json({ error: WRONG }, { status: 400 });
  }
  const token = await issueToken(user);
  return Response.json(
    { token, username: user.username, orgName: await orgName(user.tenant) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
