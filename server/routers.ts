import { COOKIE_NAME } from "@shared/const";
import { isAdminAccount } from "./_core/admin";
import {
  adminCredentialsConfigured,
  sessionUserForAdmin,
  verifyAdminCredentials,
} from "./_core/auth";
import { getSessionCookieOptions } from "./_core/cookies";
import { SESSION_COOKIE_MAX_AGE_MS, signSession } from "./_core/session";
import { systemRouter } from "./_core/systemRouter";
import { adminProcedure, publicProcedure, router } from "./_core/trpc";
import { ENV } from "./_core/env";
import { TRPCError } from "@trpc/server";
import {
  MAX_LIVE_DURATION_TICKS,
  MAX_LIVE_STAKE,
  getDerivSession,
  isLiveTradingAllowed,
} from "./deriv";
import { z } from "zod";

const SYMBOL_PATTERN = /^[A-Z0-9]{3,20}$/;

export const derivRouter = router({
  /**
   * What the server knows about the live-trading setup. Never returns the
   * token itself — only whether one is configured and authorized.
   */
  status: adminProcedure.query(async () => {
    const base = {
      liveEnabled: ENV.liveTradingEnabled,
      tokenConfigured: ENV.derivToken.length > 0,
      maxStake: MAX_LIVE_STAKE,
      maxDurationTicks: MAX_LIVE_DURATION_TICKS,
    };
    if (!isLiveTradingAllowed()) {
      return { ...base, authorized: false, balance: null as number | null };
    }
    try {
      const session = getDerivSession();
      await session.authorize(ENV.derivToken);
      const balance = await session.balance();
      return { ...base, authorized: true, balance: Number.isFinite(balance) ? balance : null };
    } catch {
      return { ...base, authorized: false, balance: null as number | null };
    }
  }),

  /**
   * Place ONE real Rise/Fall contract. Admin-only, zod-validated, and the
   * server re-checks live trading + hard caps no matter what the client sent.
   */
  placeRiseFall: adminProcedure
    .input(
      z.object({
        symbol: z.string().regex(SYMBOL_PATTERN),
        direction: z.enum(["rise", "fall"]),
        stake: z.number().positive().max(MAX_LIVE_STAKE),
        durationTicks: z.number().int().min(1).max(MAX_LIVE_DURATION_TICKS),
      }),
    )
    .mutation(async ({ input }) => {
      if (!isLiveTradingAllowed()) {
        throw new Error(
          "Live trading is not enabled on the server. Enable TICKWISE_LIVE_TRADING and configure TICKWISE_DERIV_API_TOKEN first.",
        );
      }
      const session = getDerivSession();
      const order = await session.buyRiseFall({
        symbol: input.symbol,
        direction: input.direction,
        stake: input.stake,
        durationTicks: input.durationTicks,
        token: ENV.derivToken,
      });
      return order;
    }),

  /** Ask the server once whether a live contract has settled. */
  contractStatus: adminProcedure
    .input(z.object({ contractId: z.number().int().positive() }))
    .query(async ({ input }) => {
      if (!isLiveTradingAllowed()) {
        throw new Error("Live trading is not enabled on the server.");
      }
      return getDerivSession().contractStatus(input.contractId);
    }),
});

export const appRouter = router({
    // if you need to use socket.io, read and register route in server/_core/index.ts, all api should start with '/api/' so that the gateway can route correctly
  system: systemRouter,
  deriv: derivRouter,
  auth: router({
    me: publicProcedure.query(opts =>
      opts.ctx.user && ENV.devBypass ? opts.ctx.user : isAdminAccount(opts.ctx.user) ? opts.ctx.user : null,
    ),

    /** Self-hosted email + password login for the single admin account. */
    login: publicProcedure
      .input(
        z.object({
          email: z.string().min(3).max(320).email(),
          password: z.string().min(1).max(256),
        }),
      )
      .mutation(async ({ input, ctx }) => {
        if (!adminCredentialsConfigured()) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "Login is not configured. Set TICKWISE_ADMIN_EMAIL and TICKWISE_ADMIN_PASSWORD (or TICKWISE_ADMIN_PASSWORD_HASH) in the server's protected settings.",
          });
        }
        if (!verifyAdminCredentials(input.email, input.password)) {
          throw new TRPCError({ code: "UNAUTHORIZED", message: "Wrong email or password." });
        }
        const user = await sessionUserForAdmin(input.email.trim().toLowerCase());
        const token = await signSession({
          openId: user.openId,
          email: user.email ?? "",
          name: user.name ?? "Administrator",
          role: user.role === "admin" ? "admin" : "user",
        });
        const cookieOptions = getSessionCookieOptions(ctx.req);
        ctx.res.cookie(COOKIE_NAME, token, { ...cookieOptions, maxAge: SESSION_COOKIE_MAX_AGE_MS });
        return { user } as const;
      }),

    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return {
        success: true,
      } as const;
    }),
  }),

  // TODO: add feature routers here, e.g.
  // todo: router({
  //   list: protectedProcedure.query(({ ctx }) =>
  //     db.getUserTodos(ctx.user.id)
  //   ),
  // }),
});

export type AppRouter = typeof appRouter;
