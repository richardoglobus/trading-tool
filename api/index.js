import crypto from "node:crypto";

const COOKIE_NAME = "tickwise_session";
const SESSION_MAX_AGE = 60 * 60 * 24 * 365;

function json(res, status, body, headers = {}) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
  res.end(JSON.stringify(body));
}

function trpcOk(res, value) {
  json(res, 200, [{ result: { data: { json: value } } }]);
}

function trpcError(res, code, message, status = 400) {
  json(res, status, [{ error: { json: { message, data: { code, httpStatus: status } } } }]);
}

function b64url(value) {
  return Buffer.from(value).toString("base64url");
}

function signSession(payload) {
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64url(JSON.stringify({ ...payload, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 604800 }));
  const secret = process.env.TICKWISE_SESSION_SECRET || "tickwise-development-secret";
  const signature = crypto.createHmac("sha256", secret).update(`${header}.${body}`).digest("base64url");
  return `${header}.${body}.${signature}`;
}

function readSession(req) {
  const cookie = String(req.headers.cookie || "");
  const match = cookie.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${COOKIE_NAME}=`));
  if (!match) return null;
  const token = match.slice(COOKIE_NAME.length + 1);
  try {
    const [header, body, signature] = token.split(".");
    const secret = process.env.TICKWISE_SESSION_SECRET || "tickwise-development-secret";
    const expected = crypto.createHmac("sha256", secret).update(`${header}.${body}`).digest("base64url");
    if (!signature || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

function cookieHeader(token, maxAge = SESSION_MAX_AGE) {
  return `${COOKIE_NAME}=${token}; Max-Age=${maxAge}; Path=/; HttpOnly; Secure; SameSite=Lax`;
}

async function readBody(req) {
  if (req.method === "GET") return null;
  let text = "";
  for await (const chunk of req) text += chunk;
  if (!text) return null;
  try { return JSON.parse(text); } catch { return null; }
}

function inputFrom(body, url) {
  if (body) {
    const item = Array.isArray(body) ? body[0] : body[0] ?? body;
    return item?.json ?? item?.data ?? item ?? {};
  }
  const raw = url.searchParams.get("input");
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    const item = parsed?.[0] ?? parsed;
    return item?.json ?? item?.data ?? item ?? {};
  } catch { return {}; }
}

async function supabase(path, init = {}) {
  const base = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const key = process.env.SUPABASE_SERVER_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;
  if (!base || !key) throw new Error("Supabase is not configured");
  const response = await fetch(`${base}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...(init.headers || {}) },
  });
  if (!response.ok) throw new Error(`Supabase request failed (${response.status})`);
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

async function ensureUser(email) {
  await supabase("tickwise_users", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ openId: `local:${email}`, email, name: "Administrator", loginMethod: "password", role: "admin", lastSignedIn: new Date().toISOString(), updatedAt: new Date().toISOString() }),
  });
}

async function handleProcedure(req, res, procedure, input) {
  if (procedure === "auth.me") {
    const session = readSession(req);
    return trpcOk(res, session && session.role === "admin" ? { id: 0, openId: session.openId, name: session.name, email: session.email, loginMethod: "password", role: "admin" } : null);
  }
  if (procedure === "auth.logout") {
    return trpcOk(res, { success: true });
  }
  if (procedure === "auth.login") {
    const email = String(input.email || "").trim().toLowerCase();
    const password = String(input.password || "");
    const configuredEmail = String(process.env.TICKWISE_ADMIN_EMAIL || "").trim().toLowerCase();
    const configuredPassword = String(process.env.TICKWISE_ADMIN_PASSWORD || "");
    if (!configuredEmail || !configuredPassword) return trpcError(res, "PRECONDITION_FAILED", "Login is not configured.", 412);
    if (email !== configuredEmail || password !== configuredPassword) return trpcError(res, "UNAUTHORIZED", "Wrong email or password.", 401);
    const user = { id: 0, openId: `local:${email}`, name: "Administrator", email, loginMethod: "password", role: "admin" };
    try { await ensureUser(email); } catch (error) { console.error("Supabase user upsert failed", error); }
    const token = signSession({ openId: user.openId, email, name: user.name, role: "admin" });
    res.setHeader("Set-Cookie", cookieHeader(token));
    return trpcOk(res, { user });
  }
  const session = readSession(req);
  if (!session || session.role !== "admin") return trpcError(res, "UNAUTHORIZED", "Not authenticated.", 401);
  const owner = session.email || session.openId;
  if (procedure === "workspace.load") {
    const rows = await supabase(`tickwise_workspace_state?select=payload&owner=eq.${encodeURIComponent(owner)}&limit=1`);
    return trpcOk(res, { state: rows?.[0]?.payload ?? null });
  }
  if (procedure === "workspace.save") {
    const state = input.state && typeof input.state === "object" ? input.state : {};
    if (JSON.stringify(state).length > 1000000) return trpcError(res, "BAD_REQUEST", "Workspace data exceeds the 1 MB limit.", 400);
    await supabase("tickwise_workspace_state", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify({ owner, payload: state, updatedAt: new Date().toISOString() }) });
    return trpcOk(res, { saved: true });
  }
  return trpcError(res, "NOT_FOUND", `Unknown procedure: ${procedure}`, 404);
}

export default async function handler(req, res) {
  const url = new URL(req.url || "/", "https://tickwise.local");
  const routed = url.searchParams.get("path") || url.pathname;
  const path = routed.replace(/^\//, "").replace(/^api\//, "");
  if (path === "health" || path === "api/health" || path === "") return json(res, 200, { status: "ok" });
  if (!path.startsWith("trpc/")) return json(res, 404, { error: "Not found" });
  const procedure = path.slice("trpc/".length);
  const body = await readBody(req);
  try { return await handleProcedure(req, res, procedure, inputFrom(body, url)); }
  catch (error) { console.error("Tickwise API error", error); return trpcError(res, "INTERNAL_SERVER_ERROR", "The server could not complete the request.", 500); }
}
