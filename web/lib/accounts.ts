import { createHash, createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { store } from "./store";

/**
 * Users and organizations, managed by the admin at /admin.
 *
 * - The admin signs in with ADMIN_USERNAME and ADMIN_PASSWORD (the only settings in Vercel).
 * - The admin creates organizations and users. A user belongs to one organization and sees only its
 *   forms and calls. "main" is Pro Algorithm itself: the work plan and the CRM.
 * - The desktop app signs in with a username and password and gets a long-lived sign-in token, which it
 *   sends in the same x-app-token header the old shared code used. The old code (APP_TOKEN) still works.
 */

export const MAIN_TENANT = "main";
export const MAIN_ORG_NAME = "Pro Algorithm";

export interface User {
  username: string;
  tenant: string;
  /** "s1$<salt>$<scrypt hash>", base64url. */
  pass: string;
  /** Bumped on a new password: every device signed in with the old one is signed out. */
  ver: number;
  createdAt: number;
  lastLogin?: number;
}

export interface Org {
  id: string;
  name: string;
  createdAt: number;
}

interface TokenRecord {
  username: string;
  ver: number;
  createdAt: number;
}

const K = {
  users: "acct:users",
  orgs: "acct:orgs",
  token: (hash: string) => `acct:tok:${hash}`,
  secret: "acct:secret",
  fails: (who: string) => `acct:fail:${who}`,
};

const TOKEN_TTL_SEC = 60 * 60 * 24 * 365 * 3;

// ---------- passwords ----------

function scrypt(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scryptCb(password.normalize("NFC"), salt, 64, { N: 16384, r: 8, p: 1 }, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `s1$${salt.toString("base64url")}$${(await scrypt(password, salt)).toString("base64url")}`;
}

async function passwordMatches(password: string, stored: string): Promise<boolean> {
  const [v, salt, hash] = stored.split("$");
  if (v !== "s1" || !salt || !hash) return false;
  const want = Buffer.from(hash, "base64url");
  const got = await scrypt(password, Buffer.from(salt, "base64url"));
  return got.length === want.length && timingSafeEqual(got, want);
}

// A fixed hash to check against when the username does not exist, so both cases take as long.
let dummyHash: Promise<string> | null = null;

// ---------- names ----------

export const normUsername = (s: unknown) => String(s ?? "").trim().toLowerCase().normalize("NFC");

/** Letters (Hebrew too), digits and . _ - @, 2 to 40 characters. */
export function usernameProblem(username: string): string | null {
  if (!/^[\p{L}\p{N}._@-]{2,40}$/u.test(username)) return "שם משתמש: 2 עד 40 תווים, אותיות, ספרות או . _ - @, בלי רווחים.";
  return null;
}

export function passwordProblem(password: string): string | null {
  if (password.length < 8) return "סיסמה: לפחות 8 תווים.";
  if (password.length > 200) return "סיסמה ארוכה מדי.";
  return null;
}

/** A password the admin can hand out: 12 letters and digits, without look-alikes (0/O, 1/l). */
export function newPassword(): string {
  const abc = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = randomBytes(12);
  return Array.from(bytes, (b) => abc[b % abc.length]).join("");
}

// ---------- organizations ----------

export async function listOrgs(): Promise<(Org & { builtin: boolean })[]> {
  const stored = (await store.hAll<Org>(K.orgs)).sort((a, b) => a.createdAt - b.createdAt);
  return [{ id: MAIN_TENANT, name: MAIN_ORG_NAME, createdAt: 0, builtin: true }, ...stored.map((o) => ({ ...o, builtin: false }))];
}

export async function orgName(id: string): Promise<string> {
  if (id === MAIN_TENANT) return MAIN_ORG_NAME;
  return (await store.hGet<Org>(K.orgs, id))?.name ?? id;
}

export async function orgExists(id: string): Promise<boolean> {
  return id === MAIN_TENANT || !!(await store.hGet<Org>(K.orgs, id));
}

export function orgNameProblem(name: string): string | null {
  if (name.length < 2 || name.length > 60) return "שם הארגון: 2 עד 60 תווים.";
  return null;
}

export async function createOrg(name: string): Promise<Org> {
  const org: Org = { id: `o_${randomBytes(5).toString("hex")}`, name, createdAt: Date.now() };
  await store.hPut(K.orgs, org.id, org);
  return org;
}

export async function renameOrg(id: string, name: string): Promise<boolean> {
  const org = await store.hGet<Org>(K.orgs, id);
  if (!org) return false;
  await store.hPut(K.orgs, id, { ...org, name });
  return true;
}

/** Only an empty organization goes: its forms stay stored, and come back if one with the same id ever returns (never). */
export async function deleteOrg(id: string): Promise<"ok" | "has-users" | "missing"> {
  if (id === MAIN_TENANT || !(await store.hGet<Org>(K.orgs, id))) return "missing";
  if ((await listUsers()).some((u) => u.tenant === id)) return "has-users";
  await store.hDrop(K.orgs, id);
  return "ok";
}

// ---------- users ----------

export async function listUsers(): Promise<User[]> {
  return (await store.hAll<User>(K.users)).sort((a, b) => a.createdAt - b.createdAt);
}

export const getUser = (username: string) => store.hGet<User>(K.users, normUsername(username));

export async function createUser(username: string, password: string, tenant: string): Promise<User | "exists"> {
  if (await getUser(username)) return "exists";
  const user: User = { username, tenant, pass: await hashPassword(password), ver: 1, createdAt: Date.now() };
  await store.hPut(K.users, username, user);
  return user;
}

export async function updateUser(
  username: string,
  change: { password?: string; tenant?: string },
): Promise<User | null> {
  const user = await getUser(username);
  if (!user) return null;
  if (change.password) {
    user.pass = await hashPassword(change.password);
    user.ver += 1; // signs out every device that used the old password
  }
  if (change.tenant && change.tenant !== user.tenant) {
    user.tenant = change.tenant;
    user.ver += 1; // the app reloads its forms on the next sign-in
  }
  await store.hPut(K.users, user.username, user);
  forgetCachedTokens();
  return user;
}

export async function deleteUser(username: string): Promise<void> {
  await store.hDrop(K.users, normUsername(username));
  forgetCachedTokens();
}

// ---------- sign-in from the desktop app ----------

const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");

/** Brute-force guard: 10 wrong passwords per username, or 30 per address, in 15 minutes. */
export async function tooManyFailures(username: string, ip: string): Promise<boolean> {
  const [u, a] = await Promise.all([store.kvGet<number>(K.fails(`u:${username}`)), store.kvGet<number>(K.fails(`ip:${ip}`))]);
  return Number(u) >= 10 || Number(a) >= 30;
}

export async function recordFailure(username: string, ip: string): Promise<void> {
  await Promise.all([store.kvIncr(K.fails(`u:${username}`), 900), store.kvIncr(K.fails(`ip:${ip}`), 900)]);
}

/** The user when the password is right, else null. Takes the same time whether or not the user exists. */
export async function checkPassword(username: string, password: string): Promise<User | null> {
  const user = await getUser(username);
  if (!user) {
    dummyHash ??= hashPassword("not-a-real-password");
    await passwordMatches(password, await dummyHash);
    return null;
  }
  return (await passwordMatches(password, user.pass)) ? user : null;
}

/** A new sign-in token for the desktop app ("u1." + 32 random bytes). Only its hash is stored. */
export async function issueToken(user: User): Promise<string> {
  const token = `u1.${randomBytes(32).toString("base64url")}`;
  await store.kvSet(K.token(tokenHash(token)), { username: user.username, ver: user.ver, createdAt: Date.now() } satisfies TokenRecord, TOKEN_TTL_SEC);
  await store.hPut(K.users, user.username, { ...user, lastLogin: Date.now() });
  return token;
}

export async function revokeToken(token: string): Promise<void> {
  await store.kvDel(K.token(tokenHash(token)));
  cache.delete(token);
}

export const isUserToken = (token: string) => token.startsWith("u1.");

// Every call (an audio chunk every 20 seconds) checks the token: keep answers for a short while.
const cache = new Map<string, { user: User | null; until: number }>();
const CACHE_MS = 30_000;
function forgetCachedTokens() {
  cache.clear();
}

/** The user behind a sign-in token, or null when it was signed out, the password changed or the user was deleted. */
export async function userOfToken(token: string): Promise<User | null> {
  const hit = cache.get(token);
  if (hit && hit.until > Date.now()) return hit.user;
  const rec = await store.kvGet<TokenRecord>(K.token(tokenHash(token)));
  const user = rec ? await getUser(rec.username) : null;
  const valid = user && user.ver === rec!.ver ? user : null;
  if (cache.size > 500) cache.clear();
  cache.set(token, { user: valid, until: Date.now() + CACHE_MS });
  return valid;
}

// ---------- the admin ----------

export const adminConfigured = () => !!(process.env.ADMIN_USERNAME && process.env.ADMIN_PASSWORD);

function safeEqual(got: string, expected: string): boolean {
  if (!expected) return false;
  const a = createHash("sha256").update(got).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export function adminCredentialsMatch(username: string, password: string): boolean {
  if (!adminConfigured()) return false;
  // Both compared, always, so a wrong username takes as long as a wrong password.
  const u = safeEqual(normUsername(username), normUsername(process.env.ADMIN_USERNAME));
  const p = safeEqual(password, process.env.ADMIN_PASSWORD!);
  return u && p;
}

export const ADMIN_COOKIE = "pa_admin";
const ADMIN_SESSION_MS = 1000 * 60 * 60 * 24 * 7;

/** Keyed with the admin's own username and password: changing the password in Vercel signs the admin out everywhere. */
const adminKey = () => createHash("sha256").update(`admin|${normUsername(process.env.ADMIN_USERNAME)}|${process.env.ADMIN_PASSWORD}`).digest();

export function adminCookieValue(): { value: string; maxAge: number } {
  const exp = Date.now() + ADMIN_SESSION_MS;
  const mac = createHmac("sha256", adminKey()).update(`admin:${exp}`).digest("base64url");
  return { value: `${exp}.${mac}`, maxAge: ADMIN_SESSION_MS / 1000 };
}

export function adminCookieValid(value: string | undefined | null): boolean {
  if (!value || !adminConfigured()) return false;
  const m = /^(\d+)\.([A-Za-z0-9_-]+)$/.exec(value);
  if (!m || Number(m[1]) < Date.now()) return false;
  const want = createHmac("sha256", adminKey()).update(`admin:${m[1]}`).digest("base64url");
  return safeEqual(m[2], want);
}

/** For API routes: the admin cookie from the request's Cookie header. */
export function isAdminRequest(req: Request): boolean {
  const raw = req.headers.get("cookie") ?? "";
  const m = new RegExp(`(?:^|;\\s*)${ADMIN_COOKIE}=([^;]+)`).exec(raw);
  return adminCookieValid(m ? decodeURIComponent(m[1]) : null);
}

// ---------- a server secret for signed links ----------

let secret: Promise<Buffer> | null = null;

/** A random secret made once and kept in the store, so links can be signed without another setting in Vercel. */
export function serverSecret(): Promise<Buffer> {
  secret ??= (async () => {
    await store.kvSetNx(K.secret, { v: randomBytes(32).toString("base64url") });
    const got = await store.kvGet<{ v: string }>(K.secret);
    if (!got?.v) throw new Error("no server secret");
    return Buffer.from(got.v, "base64url");
  })().catch((e) => {
    secret = null;
    throw e;
  });
  return secret;
}

/** The caller's address, for the brute-force guard. */
export function clientIp(req: Request): string {
  return (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || req.headers.get("x-real-ip") || "local";
}
