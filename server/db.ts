import type { InsertUser, User } from "../drizzle/schema.js";

const SUPABASE_USERS_TABLE = "tickwise_users";
const SUPABASE_WORKSPACE_TABLE = "tickwise_workspace_state";

type SupabaseRow = Record<string, unknown>;

function getSupabaseConfig() {
  const url = process.env.SUPABASE_URL?.replace(/\/$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SERVER_KEY ?? process.env.SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  return { url, key };
}

async function supabaseRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const config = getSupabaseConfig();
  if (!config) throw new Error("Supabase is not configured. Set SUPABASE_URL and a server-side Supabase key.");

  const response = await fetch(`${config.url}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: config.key,
      Authorization: `Bearer ${config.key}`,
      "Content-Type": "application/json",
      ...init.headers,
    },
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`Supabase request failed (${response.status}): ${detail.slice(0, 500)}`);
  }

  const text = await response.text();
  return (text ? JSON.parse(text) : null) as T;
}

export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) throw new Error("User openId is required for upsert");

  await supabaseRequest<SupabaseRow[]>(SUPABASE_USERS_TABLE, {
    method: "POST",
    headers: {
      Prefer: "resolution=merge-duplicates,return=minimal",
    },
    body: JSON.stringify({
      openId: user.openId,
      name: user.name ?? null,
      email: user.email ?? null,
      loginMethod: user.loginMethod ?? null,
      role: user.role ?? "user",
      lastSignedIn: (user.lastSignedIn ?? new Date()).toISOString(),
      updatedAt: new Date().toISOString(),
    }),
  });
}

export async function getUserByOpenId(openId: string): Promise<User | undefined> {
  const rows = await supabaseRequest<User[]>(
    `${SUPABASE_USERS_TABLE}?select=id,openId,name,email,loginMethod,role,createdAt,updatedAt,lastSignedIn&openId=eq.${encodeURIComponent(openId)}&limit=1`,
  );
  return rows[0];
}

export async function readWorkspaceState(owner: string): Promise<Record<string, unknown> | null> {
  const rows = await supabaseRequest<Array<{ payload: Record<string, unknown> }>>(
    `${SUPABASE_WORKSPACE_TABLE}?select=payload&owner=eq.${encodeURIComponent(owner)}&limit=1`,
  );
  return rows[0]?.payload ?? null;
}

export async function writeWorkspaceState(owner: string, payload: Record<string, unknown>): Promise<void> {
  await supabaseRequest<SupabaseRow[]>(SUPABASE_WORKSPACE_TABLE, {
    method: "POST",
    headers: {
      Prefer: "resolution=merge-duplicates,return=minimal",
    },
    body: JSON.stringify({ owner, payload, updatedAt: new Date().toISOString() }),
  });
}
