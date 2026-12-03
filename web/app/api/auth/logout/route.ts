import { isUserToken, revokeToken } from "@/lib/accounts";

export const dynamic = "force-dynamic";

/** Signs this computer out: its sign-in token stops working. The old shared code has nothing to sign out. */
export async function POST(req: Request) {
  const token = req.headers.get("x-app-token") ?? "";
  if (isUserToken(token)) await revokeToken(token);
  return Response.json({ ok: true });
}
