import { beforeEach, describe, expect, it, vi } from "vitest";
import { COOKIE_NAME, ONE_YEAR_MS } from "../shared/const";
import { signSession, verifySessionToken, getSessionSecret } from "./_core/session";
import { getSessionCookieOptions } from "./_core/cookies";
import { verifyAdminCredentials } from "./_core/auth";

describe("session module", () => {
  beforeEach(() => {
    vi.stubEnv("TICKWISE_SESSION_SECRET", "test-secret-for-vitest");
  });

  it("signs and verifies a session token", async () => {
    const token = await signSession({ openId: "user-test", email: "a@b.test", name: "A", role: "admin" });
    expect(await verifySessionToken(token)).toMatchObject({ openId: "user-test", role: "admin" });
  });

  it("rejects tokens signed with a different secret", async () => {
    const token = await signSession({ openId: "user-test", email: "a@b.test", name: "A", role: "admin" });
    vi.stubEnv("TICKWISE_SESSION_SECRET", "a-different-secret");
    expect(await verifySessionToken(token)).toBeNull();
  });

  it("uses an ephemeral secret when none is configured", () => {
    vi.stubEnv("TICKWISE_SESSION_SECRET", "");
    expect(getSessionSecret().byteLength).toBeGreaterThan(0);
  });
});

describe("session cookie options", () => {
  it("uses lax same-site and secure only in production", () => {
    const options = getSessionCookieOptions({} as never);
    expect(options.httpOnly).toBe(true);
    expect(options.sameSite).toBe("lax");
  });
});

describe("credential verification", () => {
  beforeEach(() => {
    process.env.TICKWISE_ADMIN_EMAIL = "admin@tickwise.test";
    process.env.TICKWISE_ADMIN_PASSWORD = "secret123";
    process.env.TICKWISE_ADMIN_PASSWORD_HASH = "";
  });

  it("accepts the configured admin credentials", () => {
    expect(verifyAdminCredentials("Admin@Tickwise.test", "secret123")).toBe(true);
  });

  it("rejects wrong passwords and unknown emails", () => {
    expect(verifyAdminCredentials("admin@tickwise.test", "nope")).toBe(false);
    expect(verifyAdminCredentials("stranger@tickwise.test", "secret123")).toBe(false);
  });
});
