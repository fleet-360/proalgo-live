"use client";

import { useState } from "react";
import type { AdminOrg, AdminUser } from "@/lib/admin-api";

type Data = { users: AdminUser[]; orgs: AdminOrg[] };

const DOWNLOAD_URL = "https://github.com/fleet-360/proalgo-live/releases/latest";
const NEW_ORG = "__new__";

/** A password to hand out: 12 letters and digits, without look-alikes (0/O, 1/l). */
function makePassword(): string {
  const abc = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => abc[b % abc.length]).join("");
}

const day = (t: number | null) => (t ? new Date(t).toLocaleDateString("he-IL", { day: "numeric", month: "numeric", year: "2-digit" }) : "עוד לא");

async function call(method: string, url: string, body?: unknown): Promise<Data> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    location.reload();
    throw new Error("צריך להתחבר מחדש.");
  }
  if (!res.ok) throw new Error(data.error || `שגיאה ${res.status}`);
  return data as Data;
}

// ------------------------------------------------------------------

export function AdminLogin() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "ההתחברות נכשלה.");
      location.reload();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="adm-login">
      <form className="adm-card adm-login-card" onSubmit={submit}>
        <h1>ניהול משתמשים</h1>
        <p className="adm-muted">Pro Algorithm Live</p>
        <label className="adm-field">
          שם משתמש
          <input className="inp" dir="ltr" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} autoFocus />
        </label>
        <label className="adm-field">
          סיסמה
          <input className="inp" dir="ltr" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && <div className="adm-error" role="alert">{error}</div>}
        <button className="btn primary big" disabled={busy || !username || !password}>
          {busy ? "מתחבר…" : "כניסה"}
        </button>
      </form>
    </div>
  );
}

// ------------------------------------------------------------------

/** What to send a new user, ready to copy. */
function Handout({ title, username, password, onClose }: { title: string; username: string; password: string; onClose: () => void }) {
  const text = `שם משתמש: ${username}\nסיסמה: ${password}\nהורדת האפליקציה: ${DOWNLOAD_URL}`;
  const [copied, setCopied] = useState(false);
  return (
    <div className="adm-handout" role="status">
      <div className="adm-handout-head">
        <b>{title}</b>
        <button className="btn small" onClick={onClose} aria-label="סגור">✕</button>
      </div>
      <p className="adm-muted">שלחו למשתמש. את הסיסמה לא תראו שוב: אם היא תאבד, יוצרים סיסמה חדשה.</p>
      <pre dir="rtl">{text}</pre>
      <button
        className="btn"
        onClick={async () => {
          await navigator.clipboard.writeText(text);
          setCopied(true);
        }}
      >
        {copied ? "הועתק ✓" : "העתקה"}
      </button>
    </div>
  );
}

function NewUser({ data, onData }: { data: Data; onData: (d: Data, handout: { title: string; username: string; password: string }) => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState(makePassword);
  const [tenant, setTenant] = useState(data.orgs[0]?.id ?? "main");
  const [orgName, setOrgName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const isNew = tenant === NEW_ORG;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const d = await call("POST", "/api/admin/users", isNew ? { username, password, newOrgName: orgName } : { username, password, tenant });
      const name = username.trim().toLowerCase();
      onData(d, { title: `המשתמש ${name} נוצר`, username: name, password });
      if (isNew) setTenant(d.orgs[d.orgs.length - 1]?.id ?? "main");
      setUsername("");
      setOrgName("");
      setPassword(makePassword());
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="adm-card" onSubmit={submit}>
      <h2>משתמש חדש</h2>
      <div className="adm-grid">
        <label className="adm-field">
          שם משתמש
          <input className="inp" dir="ltr" autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="dana" />
        </label>
        <label className="adm-field">
          סיסמה
          <div className="adm-inline">
            <input className="inp" dir="ltr" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            <button type="button" className="btn small" onClick={() => setPassword(makePassword())} title="סיסמה אקראית חדשה">
              ↻
            </button>
          </div>
        </label>
        <label className="adm-field">
          ארגון
          <select className="inp" value={tenant} onChange={(e) => setTenant(e.target.value)}>
            {data.orgs.map((o) => (
              <option key={o.id} value={o.id}>
                {o.builtin ? `${o.name} (תוכנית העבודה)` : o.name}
              </option>
            ))}
            <option value={NEW_ORG}>+ ארגון חדש…</option>
          </select>
        </label>
        {isNew && (
          <label className="adm-field">
            שם הארגון החדש
            <input className="inp" value={orgName} onChange={(e) => setOrgName(e.target.value)} placeholder="שם החברה" />
          </label>
        )}
      </div>
      <p className="adm-muted small">
        משתמשים באותו ארגון רואים את אותם טפסים. ארגון חדש מתחיל בלי טופס: המשתמש לוחץ באפליקציה &quot;ניהול טפסים&quot; ומעלה את המסמך, או שאתם עושים את זה בשבילו מכאן.
      </p>
      {error && <div className="adm-error" role="alert">{error}</div>}
      <div>
        <button className="btn primary" disabled={busy || !username.trim() || !password || (isNew && !orgName.trim())}>
          {busy ? "יוצר…" : "צור משתמש"}
        </button>
      </div>
    </form>
  );
}

function UserRow({
  user,
  orgs,
  run,
  onHandout,
}: {
  user: AdminUser;
  orgs: AdminOrg[];
  run: (fn: () => Promise<Data>) => Promise<boolean>;
  onHandout: (h: { title: string; username: string; password: string }) => void;
}) {
  const path = `/api/admin/users/${encodeURIComponent(user.username)}`;
  return (
    <tr>
      <td dir="ltr" className="adm-user">{user.username}</td>
      <td>{day(user.createdAt)}</td>
      <td>{day(user.lastLogin)}</td>
      <td className="adm-actions">
        <button
          className="btn small"
          onClick={async () => {
            if (!confirm(`ליצור סיסמה חדשה ל-${user.username}? המחשבים שמחוברים עם הסיסמה הישנה יתנתקו.`)) return;
            const password = makePassword();
            if (await run(() => call("PATCH", path, { password }))) onHandout({ title: `סיסמה חדשה ל-${user.username}`, username: user.username, password });
          }}
        >
          סיסמה חדשה
        </button>
        {orgs.length > 1 && (
          <select
            className="inp small"
            aria-label={`העברת ${user.username} לארגון אחר`}
            value=""
            onChange={async (e) => {
              const to = orgs.find((o) => o.id === e.target.value);
              if (!to || !confirm(`להעביר את ${user.username} ל-${to.name}? המשתמש יצטרך להתחבר שוב.`)) return;
              await run(() => call("PATCH", path, { tenant: to.id }));
            }}
          >
            <option value="">העברה…</option>
            {orgs
              .filter((o) => o.id !== user.tenant)
              .map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
          </select>
        )}
        <button
          className="btn small danger"
          onClick={async () => {
            if (!confirm(`למחוק את המשתמש ${user.username}? הוא יתנתק מיד. השיחות והטפסים של הארגון נשארים.`)) return;
            await run(() => call("DELETE", path));
          }}
        >
          מחיקה
        </button>
      </td>
    </tr>
  );
}

function OrgCard({
  org,
  data,
  run,
  onHandout,
}: {
  org: AdminOrg;
  data: Data;
  run: (fn: () => Promise<Data>) => Promise<boolean>;
  onHandout: (h: { title: string; username: string; password: string }) => void;
}) {
  const users = data.users.filter((u) => u.tenant === org.id);
  const base = `/api/admin/orgs/${encodeURIComponent(org.id)}`;

  async function openForms() {
    const w = window.open("about:blank", "_blank");
    try {
      const res = await fetch(`${base}/forms-link`, { method: "POST" });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error);
      if (w) w.location.href = d.url;
      else location.href = d.url;
    } catch (err) {
      w?.close();
      alert((err as Error).message || "לא הצלחתי לפתוח את ניהול הטפסים.");
    }
  }

  return (
    <section className="adm-card adm-org">
      <div className="adm-org-head">
        <div>
          <h3>{org.name}</h3>
          <span className="adm-muted small">
            {org.builtin ? "תוכנית העבודה וה-CRM · " : ""}
            {users.length === 1 ? "משתמש אחד" : `${users.length} משתמשים`}
          </span>
        </div>
        <div className="adm-actions">
          <button className="btn small" onClick={openForms}>
            ניהול טפסים ↗
          </button>
          {!org.builtin && (
            <button
              className="btn small"
              onClick={async () => {
                const name = prompt("השם החדש של הארגון:", org.name)?.trim();
                if (name && name !== org.name) await run(() => call("PATCH", base, { name }));
              }}
            >
              שינוי שם
            </button>
          )}
          {!org.builtin && users.length === 0 && (
            <button
              className="btn small danger"
              onClick={async () => {
                if (confirm(`למחוק את הארגון ${org.name}?`)) await run(() => call("DELETE", base));
              }}
            >
              מחיקה
            </button>
          )}
        </div>
      </div>
      {users.length > 0 ? (
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead>
              <tr>
                <th>שם משתמש</th>
                <th>נוצר</th>
                <th>התחבר לאחרונה</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <UserRow key={u.username} user={u} orgs={data.orgs} run={run} onHandout={onHandout} />
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="adm-muted small">
          {org.builtin ? "עוד אין משתמשים. מי שמחובר עם קוד הגישה הישן ממשיך לעבוד כרגיל." : "עוד אין משתמשים בארגון."}
        </p>
      )}
    </section>
  );
}

export function AdminPanel({ initial }: { initial: Data }) {
  const [data, setData] = useState(initial);
  const [handout, setHandout] = useState<{ title: string; username: string; password: string } | null>(null);
  const [error, setError] = useState("");

  async function run(fn: () => Promise<Data>): Promise<boolean> {
    setError("");
    try {
      setData(await fn());
      return true;
    } catch (err) {
      setError((err as Error).message);
      return false;
    }
  }

  return (
    <div className="adm">
      <header className="topbar">
        <div>
          <h1>ניהול משתמשים</h1>
          <div className="sub">Pro Algorithm Live</div>
        </div>
        <button
          className="btn small"
          onClick={async () => {
            await fetch("/api/admin/logout", { method: "POST" });
            location.reload();
          }}
        >
          יציאה
        </button>
      </header>
      <main className="adm-main">
        <NewUser
          data={data}
          onData={(d, h) => {
            setData(d);
            setHandout(h);
          }}
        />
        {handout && <Handout {...handout} onClose={() => setHandout(null)} />}
        {error && <div className="adm-error" role="alert">{error}</div>}
        <h2 className="adm-h2">ארגונים ומשתמשים</h2>
        {data.orgs.map((o) => (
          <OrgCard key={o.id} org={o} data={data} run={run} onHandout={setHandout} />
        ))}
        <button
          className="btn adm-add-org"
          onClick={async () => {
            const name = prompt("שם הארגון החדש:")?.trim();
            if (name) await run(() => call("POST", "/api/admin/orgs", { name }));
          }}
        >
          + ארגון חדש
        </button>
      </main>
    </div>
  );
}
