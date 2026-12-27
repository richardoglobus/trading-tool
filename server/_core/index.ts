import "dotenv/config";
import express, { type Express } from "express";
import { createServer, type Server } from "http";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { appRouter } from "../routers.js";
import { createContext } from "./context.js";
import { isAllowlistedAdminEmail } from "./admin.js";
import { readSession } from "./session.js";
import { serveStatic, setupVite } from "./vite.js";
import { ENV } from "./env.js";

export function createApp(options: { serveFrontend?: boolean } = {}): { app: Express; server?: Server } {
  const serveFrontend = options.serveFrontend ?? true;
  const app = express();
  const server = serveFrontend ? createServer(app) : undefined;
  app.disable("x-powered-by");
  const hits = new Map<string, number[]>();
  const RATE_LIMIT = 240;
  const RATE_WINDOW_MS = 60_000;

  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Content-Security-Policy", [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src https://fonts.gstatic.com",
      "img-src 'self' data:",
      "connect-src 'self' ws: wss:",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; "));
    if (ENV.isProduction) res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    if (req.path.startsWith("/api/") && req.path !== "/api/health") {
      const ip = req.ip ?? req.socket.remoteAddress ?? "unknown";
      const now = Date.now();
      const recent = (hits.get(ip) ?? []).filter(time => now - time < RATE_WINDOW_MS);
      if (recent.length >= RATE_LIMIT) {
        res.status(429).json({ error: "Too many requests. Slow down." });
        return;
      }
      recent.push(now);
      hits.set(ip, recent);
      if (hits.size > 5000) hits.clear();
    }
    next();
  });

  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ limit: "1mb", extended: true }));
  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
  app.use("/api/trpc", createExpressMiddleware({ router: appRouter, createContext }));

  if (serveFrontend) {
    app.use(async (req, res, next) => {
      const isDocumentRequest =
        (req.method === "GET" || req.method === "HEAD") &&
        !req.path.startsWith("/api") &&
        (!/\.[^/]+$/.test(req.path) || /\.html?$/i.test(req.path));
      if (!isDocumentRequest) {
        next();
        return;
      }
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");
      if (req.path.replace(/\/+$/, "") === "/login" || ENV.devBypass) {
        next();
        return;
      }
      try {
        const session = await readSession(req);
        if (session && session.role === "admin" && isAllowlistedAdminEmail(session.email)) next();
        else res.redirect(302, "/login?error=not_authorized");
      } catch {
        res.redirect(302, "/login");
      }
    });
  }

  return { app, server };
}

async function startServer() {
  const { app, server } = createApp();
  if (!server) throw new Error("The HTTP server is unavailable.");
  if (process.env.NODE_ENV === "development") await setupVite(app, server);
  else serveStatic(app);

  const port = Number(process.env.PORT || "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT");
  server.on("error", error => { console.error("Server failed:", error.message); process.exit(1); });
  server.listen(port, "0.0.0.0", () => console.log(`Server listening on port ${port}`));
}

if (!process.env.VERCEL) {
  startServer().catch(error => { console.error(error); process.exit(1); });
}
