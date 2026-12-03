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
  isPatMode,
  listPatAccounts,
} from "./deriv";
import { z } from "zod";
import { readWorkspaceState, writeWorkspaceState } from "./db";

// Deriv's OTC symbols contain lowercase prefixes (for example frxXAUUSD and
// cryBTCUSD), while synthetic markets also use underscores (for example R_10).
const SYMBOL_PATTERN = /^[A-Za-z0-9_]{3,20}$/;

export const derivRouter = router({
  /**
   * What the server knows about the live-trading setup. Never returns the
   * token itself — only whether one is configured and authorized.
   */
  status: adminProcedure.query(async () => {
    const base = {
      liveEnabled: ENV.liveTradingEnabled,
      tokenConfigured: ENV.derivToken.length > 0 || ENV.derivPat.length > 0,
      patMode: isPatMode(),
      maxStake: MAX_LIVE_STAKE,
      maxDurationTicks: MAX_LIVE_DURATION_TICKS,
    };
    if (!isLiveTradingAllowed()) {
      return { ...base, authorized: false, balance: null as number | null, accounts: [], selectedAccountId: ENV.derivAccountId || null, authorizationError: null as string | null };
    }
    try {
      if (isPatMode()) {
        // PAT flow: the REST account list carries the live balances.
        const accounts = await listPatAccounts();
        const selected = accounts.find((entry) => entry.id === ENV.derivAccountId)
          ?? accounts.find((entry) => entry.isDemo)
          ?? accounts[0];
        if (!selected) throw new Error("No Deriv account for this PAT.");
        return { ...base, authorized: true, balance: selected.balance, accounts, selectedAccountId: selected.id, authorizationError: null as string | null };
      }
      const session = getDerivSession();
      await session.authorize(ENV.derivToken);
      const balance = await session.balance();
      return { ...base, authorized: true, balance: Number.isFinite(balance) ? balance : null, accounts: [], selectedAccountId: null as string | null, authorizationError: null as string | null };
    } catch (error) {
      return {
        ...base,
        authorized: false,
        balance: null as number | null,
        accounts: [],
        selectedAccountId: ENV.derivAccountId || null,
        authorizationError: error instanceof Error ? error.message : "Unknown authorization failure.",
      };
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
        durationUnit: z.enum(["t", "m"]).optional(),
        /** PAT mode: the Deriv account this order belongs to. */
        accountId: z.string().regex(/^[A-Za-z0-9-]{3,40}$/).optional(),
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
        durationUnit: input.durationUnit,
        token: ENV.derivToken,
        accountId: input.accountId,
      });
      return order;
    }),

  /** Ask the server once whether a live contract has settled. */
  contractStatus: adminProcedure
    .input(z.object({ contractId: z.number().int().positive(), accountId: z.string().regex(/^[A-Za-z0-9-]{3,40}$/).optional() }))
    .query(async ({ input }) => {
      if (!isLiveTradingAllowed()) {
        throw new Error("Live trading is not enabled on the server.");
      }
      return getDerivSession().contractStatus(input.contractId, input.accountId);
    }),

  /** Close a user-selected contract at Deriv's current sale price. */
  sellContract: adminProcedure
    .input(z.object({ contractId: z.number().int().positive(), accountId: z.string().regex(/^[A-Za-z0-9-]{3,40}$/).optional() }))
    .mutation(async ({ input }) => {
      if (!isLiveTradingAllowed()) throw new Error("Trading is not enabled on the server.");
      return getDerivSession().sellContract(input.contractId, ENV.derivToken, input.accountId);
    }),
});

const workspaceRouter = router({
  load: adminProcedure.query(async ({ ctx }) => ({
    state: await readWorkspaceState(ctx.user.email ?? ctx.user.openId),
  })),
  save: adminProcedure
    .input(z.object({ state: z.record(z.string(), z.unknown()) }))
    .mutation(async ({ input, ctx }) => {
      const encoded = JSON.stringify(input.state);
      if (encoded.length > 1_000_000) throw new TRPCError({ code: "BAD_REQUEST", message: "Workspace data exceeds the 1 MB limit." });
      await writeWorkspaceState(ctx.user.email ?? ctx.user.openId, input.state);
      return { saved: true };
    }),
});

export const appRouter = router({
    // if you need to use socket.io, read and register route in server/_core/index.ts, all api should start with '/api/' so that the gateway can route correctly
  system: systemRouter,
  deriv: derivRouter,
  workspace: workspaceRouter,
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
