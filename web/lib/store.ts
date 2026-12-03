import { randomUUID } from "node:crypto";
import { Redis } from "@upstash/redis";
import type { EditState, Note, Segment, SessionMeta } from "./schema";
import type { Template } from "./templates";

/**
 * Session storage. Uses Upstash Redis when configured (production on Vercel),
 * otherwise an in-memory store that only works for a single local process.
 *
 * Segments and notes live in Redis lists so the two audio channels can append
 * at the same time without overwriting each other.
 */
interface Store {
  getMeta(id: string): Promise<SessionMeta | null>;
  saveMeta(meta: SessionMeta): Promise<void>;
  appendSegments(id: string, segs: Segment[]): Promise<void>;
  getSegments(id: string): Promise<Segment[]>;
  appendNote(id: string, note: Note): Promise<void>;
  getNotes(id: string): Promise<Note[]>;
  /** Returns an owner token, or null when someone else holds the lock. */
  tryLock(id: string, ttlSec: number): Promise<string | null>;
  /** Releases the lock only if it is still ours (a run that outlived its TTL must not free a newer run's lock). */
  unlock(id: string, token: string): Promise<void>;
  /** "End call" arrived while an update held the lock (kept apart from meta so it can't clobber a concurrent save). */
  setFinalRequested(id: string): Promise<void>;
  isFinalRequested(id: string): Promise<boolean>;
  /** Undo history and AI chat of /edit. Written only while holding the lock. */
  getEdit(id: string): Promise<EditState>;
  saveEdit(id: string, state: EditState): Promise<void>;
  /** An organization's forms (see templates.ts). Kept forever, unlike sessions. */
  listTemplates(tenant: string): Promise<Template[]>;
  saveTemplate(t: Template): Promise<void>;
  deleteTemplate(tenant: string, id: string): Promise<void>;
  getDefaultTemplateId(tenant: string): Promise<string | null>;
  setDefaultTemplateId(tenant: string, id: string): Promise<void>;
}

const TTL_SEC = 60 * 60 * 24 * 120; // keep sessions ~4 months

const k = {
  meta: (id: string) => `live:${id}:meta`,
  segs: (id: string) => `live:${id}:segs`,
  notes: (id: string) => `live:${id}:notes`,
  lock: (id: string) => `live:${id}:lock`,
  final: (id: string) => `live:${id}:final`,
  edit: (id: string) => `live:${id}:edit`,
  templates: (tenant: string) => `tpl:${tenant}`,
  defaultTemplate: (tenant: string) => `tpl:${tenant}:default`,
};

const emptyEdit = (): EditState => ({ history: [], chat: [] });

class RedisStore implements Store {
  constructor(private r: Redis) {}
  async getMeta(id: string) {
    return (await this.r.get<SessionMeta>(k.meta(id))) ?? null;
  }
  async saveMeta(meta: SessionMeta) {
    await this.r.set(k.meta(meta.id), meta, { ex: TTL_SEC });
  }
  async appendSegments(id: string, segs: Segment[]) {
    if (!segs.length) return;
    await this.r.rpush(k.segs(id), ...segs.map((s) => JSON.stringify(s)));
    await this.r.expire(k.segs(id), TTL_SEC);
  }
  async getSegments(id: string) {
    const raw = await this.r.lrange<string | Segment>(k.segs(id), 0, -1);
    return raw.map((x) => (typeof x === "string" ? (JSON.parse(x) as Segment) : x));
  }
  async appendNote(id: string, note: Note) {
    await this.r.rpush(k.notes(id), JSON.stringify(note));
    await this.r.expire(k.notes(id), TTL_SEC);
  }
  async getNotes(id: string) {
    const raw = await this.r.lrange<string | Note>(k.notes(id), 0, -1);
    return raw.map((x) => (typeof x === "string" ? (JSON.parse(x) as Note) : x));
  }
  async tryLock(id: string, ttlSec: number) {
    const token = randomUUID();
    return (await this.r.set(k.lock(id), token, { nx: true, ex: ttlSec })) === "OK" ? token : null;
  }
  async unlock(id: string, token: string) {
    await this.r.eval(
      'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end',
      [k.lock(id)],
      [token],
    );
  }
  async setFinalRequested(id: string) {
    await this.r.set(k.final(id), 1, { ex: 60 * 60 });
  }
  async isFinalRequested(id: string) {
    return (await this.r.exists(k.final(id))) === 1;
  }
  async getEdit(id: string) {
    return (await this.r.get<EditState>(k.edit(id))) ?? emptyEdit();
  }
  async saveEdit(id: string, state: EditState) {
    await this.r.set(k.edit(id), state, { ex: TTL_SEC });
  }
  async listTemplates(tenant: string) {
    const all = (await this.r.hgetall<Record<string, string | Template>>(k.templates(tenant))) ?? {};
    return Object.values(all).map((x) => (typeof x === "string" ? (JSON.parse(x) as Template) : x));
  }
  async saveTemplate(t: Template) {
    await this.r.hset(k.templates(t.tenant), { [t.id]: JSON.stringify(t) });
  }
  async deleteTemplate(tenant: string, id: string) {
    await this.r.hdel(k.templates(tenant), id);
  }
  async getDefaultTemplateId(tenant: string) {
    return (await this.r.get<string>(k.defaultTemplate(tenant))) ?? null;
  }
  async setDefaultTemplateId(tenant: string, id: string) {
    await this.r.set(k.defaultTemplate(tenant), id);
  }
}

class MemoryStore implements Store {
  private metas = new Map<string, SessionMeta>();
  private segs = new Map<string, Segment[]>();
  private notes = new Map<string, Note[]>();
  private locks = new Map<string, { until: number; token: string }>();
  private finals = new Set<string>();
  private edits = new Map<string, EditState>();
  private templates = new Map<string, Map<string, Template>>();
  private defaults = new Map<string, string>();
  async getMeta(id: string) {
    const m = this.metas.get(id);
    return m ? structuredClone(m) : null;
  }
  async saveMeta(meta: SessionMeta) {
    this.metas.set(meta.id, structuredClone(meta));
  }
  async appendSegments(id: string, segs: Segment[]) {
    this.segs.set(id, [...(this.segs.get(id) ?? []), ...segs]);
  }
  async getSegments(id: string) {
    return [...(this.segs.get(id) ?? [])];
  }
  async appendNote(id: string, note: Note) {
    this.notes.set(id, [...(this.notes.get(id) ?? []), note]);
  }
  async getNotes(id: string) {
    return [...(this.notes.get(id) ?? [])];
  }
  async tryLock(id: string, ttlSec: number) {
    const cur = this.locks.get(id);
    if (cur && cur.until > Date.now()) return null;
    const token = randomUUID();
    this.locks.set(id, { until: Date.now() + ttlSec * 1000, token });
    return token;
  }
  async unlock(id: string, token: string) {
    if (this.locks.get(id)?.token === token) this.locks.delete(id);
  }
  async setFinalRequested(id: string) {
    this.finals.add(id);
  }
  async isFinalRequested(id: string) {
    return this.finals.has(id);
  }
  async getEdit(id: string) {
    const e = this.edits.get(id);
    return e ? structuredClone(e) : emptyEdit();
  }
  async saveEdit(id: string, state: EditState) {
    this.edits.set(id, structuredClone(state));
  }
  async listTemplates(tenant: string) {
    return [...(this.templates.get(tenant)?.values() ?? [])].map((t) => structuredClone(t));
  }
  async saveTemplate(t: Template) {
    if (!this.templates.has(t.tenant)) this.templates.set(t.tenant, new Map());
    this.templates.get(t.tenant)!.set(t.id, structuredClone(t));
  }
  async deleteTemplate(tenant: string, id: string) {
    this.templates.get(tenant)?.delete(id);
  }
  async getDefaultTemplateId(tenant: string) {
    return this.defaults.get(tenant) ?? null;
  }
  async setDefaultTemplateId(tenant: string, id: string) {
    this.defaults.set(tenant, id);
  }
}

/** Upstash env names depend on the prefix chosen in Vercel (KV_, STORAGE_, ...), so fall back to a suffix match. */
function findRedisEnv(): { url?: string; token?: string } {
  const env = process.env;
  let url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
  let token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    const urlKey = Object.keys(env).find((k) => k.endsWith("_REST_API_URL"));
    if (urlKey) {
      const prefix = urlKey.slice(0, -"_REST_API_URL".length);
      url = env[urlKey];
      token = env[`${prefix}_REST_API_TOKEN`];
    }
  }
  return { url, token };
}

function makeStore(): Store {
  const { url, token } = findRedisEnv();
  if (url && token) return new RedisStore(new Redis({ url, token }));
  if (process.env.VERCEL) {
    console.warn("No Redis configured on Vercel: sessions will be lost between requests. Add Upstash for Redis.");
  }
  return new MemoryStore();
}

// Survive Next.js dev hot reloads.
const g = globalThis as unknown as { __liveStore?: Store };
export const store: Store =
  g.__liveStore && typeof g.__liveStore.listTemplates === "function" ? g.__liveStore : (g.__liveStore = makeStore());
