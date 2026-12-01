import { beforeEach, describe, expect, it } from "vitest";
import { appRouter } from "./routers";
import { COOKIE_NAME } from "../shared/const";
import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import type { TrpcContext } from "./_core/context";

type CookieCall = { name: string; value?: string; options: Record<string, unknown> };

function createLoginContext(): { ctx: TrpcContext; cookies: CookieCall[] } {
  const cookies: CookieCall[] = [];
  const ctx: TrpcContext = {
    user: null,
    req: {
      protocol: "https",
      headers: {},
    } as TrpcContext["req"],
    res: {
      cookie: (name: string, value: string, options: Record<string, unknown>) => {
        cookies.push({ name, value, options });
      },
      clearCookie: (name: string, options: Record<string, unknown>) => {
        cookies.push({ name, options });
      },
    } as unknown as TrpcContext["res"],
  };
  return { ctx, cookies };
}

const ADMIN_EMAIL = "admin@tickwise.test";
const ADMIN_PASSWORD = "correct-horse-battery";

beforeEach(() => {
  process.env.TICKWISE_ADMIN_EMAIL = ADMIN_EMAIL;
  process.env.TICKWISE_ADMIN_PASSWORD = ADMIN_PASSWORD;
  process.env.TICKWISE_ADMIN_PASSWORD_HASH = "";
  process.env.TICKWISE_SESSION_SECRET = "test-secret-for-vitest";
  process.env.NODE_ENV = "test";
});

describe("auth.login", () => {
  it("rejects wrong credentials", async () => {
    const { ctx } = createLoginContext();
    const caller = appRouter.createCaller(ctx);
    await expect(
      caller.auth.login({ email: ADMIN_EMAIL, password: "wrong-password" }),
    ).rejects.toThrowError(/Wrong email or password/);
  });

  it("rejects unknown emails", async () => {
    const { ctx } = createLoginContext();
    const caller = appRouter.createCaller(ctx);
    await expect(
      caller.auth.login({ email: "someone@else.test", password: ADMIN_PASSWORD }),
    ).rejects.toThrowError(/Wrong email or password/);
  });

  it("issues a signed session cookie for the admin", { timeout: 30000 }, async () => {
    const { ctx, cookies } = createLoginContext();
    const caller = appRouter.createCaller(ctx);
    const result = await caller.auth.login({ email: ADMIN_EMAIL.toUpperCase(), password: ADMIN_PASSWORD });

    expect(result.user.email.toLowerCase()).toBe(ADMIN_EMAIL);
    expect(result.user.role).toBe("admin");

    const session = cookies.find((cookie) => cookie.name === COOKIE_NAME);
    expect(session).toBeDefined();
    expect(session?.value).toBeTruthy();
    expect(session?.options.httpOnly).toBe(true);
  });

  it("verifies the issued session and exposes the admin via auth.me", { timeout: 30000 }, async () => {
    const login = createLoginContext();
    const loginCaller = appRouter.createCaller(login.ctx);
    await loginCaller.auth.login({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    const token = login.cookies.find((cookie) => cookie.name === COOKIE_NAME)?.value ?? "";

    // Simulate a follow-up request carrying the session cookie.
    const followUp = createLoginContext();
    (followUp.ctx.req as { headers: Record<string, string> }).headers.cookie = `${COOKIE_NAME}=${token}`;
    const { createContext } = await import("./_core/context");
    const opts = { req: followUp.ctx.req, res: followUp.ctx.res } as unknown as CreateExpressContextOptions;
    const ctx = await createContext(opts);
    expect(ctx.user?.role).toBe("admin");

    const caller = appRouter.createCaller(ctx);
    const me = await caller.auth.me();
    expect(me?.email.toLowerCase()).toBe(ADMIN_EMAIL);
  });

  it("clears the session cookie on logout", async () => {
    const { ctx, cookies } = createLoginContext();
    const caller = appRouter.createCaller(ctx);
    await caller.auth.logout();
    expect(cookies.some((cookie) => cookie.name === COOKIE_NAME)).toBe(true);
  });
});
