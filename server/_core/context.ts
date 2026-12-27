import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import type { User } from "../../drizzle/schema.js";
import { ENV } from "./env.js";
import { readSession } from "./session.js";

export type TrpcContext = {
  req: CreateExpressContextOptions["req"];
  res: CreateExpressContextOptions["res"];
  user: User | null;
};

function userFromSession(session: NonNullable<Awaited<ReturnType<typeof readSession>>>): User {
  const now = new Date();
  return {
    id: 0,
    openId: session.openId,
    name: session.name,
    email: session.email,
    loginMethod: "password",
    role: session.role,
    createdAt: now,
    updatedAt: now,
    lastSignedIn: now,
  };
}

export async function createContext(
  opts: CreateExpressContextOptions
): Promise<TrpcContext> {
  let user: User | null = null;

  if (ENV.devBypass) {
    // Local preview only (see ENV.devBypass): a stand-in admin so the
    // dashboard can be exercised without configured credentials.
    user = {
      id: 0,
      openId: "dev-bypass",
      name: "Local Dev Admin",
      email: ENV.adminEmail || "dev-admin@local.test",
      loginMethod: "dev-bypass",
      role: "admin",
      createdAt: new Date(),
      updatedAt: new Date(),
      lastSignedIn: new Date(),
    };
  } else {
    const session = await readSession(opts.req);
    if (session) user = userFromSession(session);
  }

  return {
    req: opts.req,
    res: opts.res,
    user,
  };
}
