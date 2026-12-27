/**
 * Credential verification for Tickwise's own email + password login.
 *
 * The admin account is defined entirely by protected server settings:
 *  - TICKWISE_ADMIN_EMAIL          the single admin email
 *  - TICKWISE_ADMIN_PASSWORD       plain admin password (simplest), OR
 *  - TICKWISE_ADMIN_PASSWORD_HASH  preferred: scrypt hash "salt:hex" made by
 *                                  scripts/hash-password.mjs
 *
 * Passwords are compared with timing-safe equality. Login is refused unless
 * BOTH an admin email and a password setting are present.
 */

import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { User } from "../../drizzle/schema.js";
import { ENV } from "./env.js";

function hashPassword(password: string, saltHex: string): Buffer {
  return scryptSync(password, Buffer.from(saltHex, "hex"), 64);
}

function timingSafeCompare(a: Buffer, b: Buffer): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function verifyAdminCredentials(email: unknown, password: unknown): boolean {
  const configuredEmail = ENV.adminEmail.trim().toLowerCase();
  if (configuredEmail.length === 0) return false;
  if (typeof email !== "string" || email.trim().toLowerCase() !== configuredEmail) return false;
  if (typeof password !== "string" || password.length === 0) return false;

  const hash = ENV.adminPasswordHash;
  if (hash.length > 0) {
    const [saltHex, expectedHex] = hash.split(":");
    if (!saltHex || !expectedHex) return false;
    try {
      return timingSafeCompare(hashPassword(password, saltHex), Buffer.from(expectedHex, "hex"));
    } catch {
      return false;
    }
  }

  const plain = ENV.adminPassword;
  if (plain.length === 0) return false;
  const a = Buffer.from(password);
  const b = Buffer.from(plain);
  return timingSafeCompare(a.length >= b.length ? a.subarray(0, b.length) : a, b.length >= a.length ? b.subarray(0, a.length) : b);
}

/** True when login is possible at all (settings present). */
export function adminCredentialsConfigured(): boolean {
  return ENV.adminEmail.trim().length > 0 && (ENV.adminPasswordHash.length > 0 || ENV.adminPassword.length > 0);
}

/**
 * Build the session user for the admin. The users table is optional now
 * (kept for template compatibility); when a database is configured the row
 * is upserted so lastSignedIn etc. stay meaningful.
 */
export async function sessionUserForAdmin(email: string): Promise<User> {
  const now = new Date();
  const user: User = {
    id: 0,
    openId: `local:${email.toLowerCase()}`,
    name: "Administrator",
    email,
    loginMethod: "password",
    role: "admin",
    createdAt: now,
    updatedAt: now,
    lastSignedIn: now,
  };

  try {
    const { upsertUser } = await import("../db.js");
    await upsertUser({ openId: user.openId, email: user.email, name: user.name, loginMethod: "password", role: "admin", lastSignedIn: now });
  } catch {
    // No database configured: sessions still work purely from the signed JWT.
  }
  return user;
}

export function newSaltHex(): string {
  return randomBytes(16).toString("hex");
}
