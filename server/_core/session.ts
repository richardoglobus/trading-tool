/**
 * Self-contained session handling for Tickwise.
 *
 * Sessions are HS256 JWTs signed with TICKWISE_SESSION_SECRET and stored in
 * an HttpOnly cookie. No third-party identity provider is involved.
 */

import { randomBytes } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import type { Request } from "express";
import { COOKIE_NAME, ONE_YEAR_MS } from "@shared/const";
import { ENV } from "./env.js";

export type SessionPayload = {
  openId: string;
  email: string;
  name: string;
  role: "user" | "admin";
};

// If no secret is configured, fall back to an ephemeral one so the server
// still runs (sessions reset on every restart). Production should set
// TICKWISE_SESSION_SECRET in protected settings.
const ephemeralSecret = randomBytes(32).toString("hex");

export function getSessionSecret(): Uint8Array {
  const secret = ENV.sessionSecret.length > 0 ? ENV.sessionSecret : ephemeralSecret;
  return new TextEncoder().encode(secret);
}

export async function signSession(payload: SessionPayload): Promise<string> {
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(getSessionSecret());
}

export async function verifySessionToken(token: string): Promise<SessionPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getSessionSecret());
    const openId = payload.openId;
    const email = payload.email;
    const role = payload.role;
    if (typeof openId !== "string" || typeof email !== "string") return null;
    if (role !== "admin" && role !== "user") return null;
    return {
      openId,
      email,
      role,
      name: typeof payload.name === "string" ? payload.name : email,
    };
  } catch {
    return null;
  }
}

/** Extract and verify the session cookie from a request. */
export async function readSession(req: Request): Promise<SessionPayload | null> {
  const header = req.headers.cookie;
  if (!header) return null;
  const pair = header.split(";").find((part) => part.trim().startsWith(`${COOKIE_NAME}=`));
  if (!pair) return null;
  const token = pair.trim().slice(COOKIE_NAME.length + 1);
  if (!token) return null;
  return verifySessionToken(token);
}

export const SESSION_COOKIE_MAX_AGE_MS = ONE_YEAR_MS;
