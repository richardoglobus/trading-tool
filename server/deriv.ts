/**
 * Minimal client for the Deriv trading API used ONLY for live mode.
 *
 * Security rules enforced here:
 * - The API token never leaves the server; it is read from the protected
 *   environment setting TICKWISE_DERIV_API_TOKEN.
 * - Live trading is refused unless TICKWISE_LIVE_TRADING=1 is set AND the
 *   token is configured AND authorization succeeds.
 * - Stake and duration are hard-capped here regardless of what the browser sends.
 *
 * Uses the global WebSocket available in Node >= 22.
 */

import { ENV } from "./_core/env";

const DERIV_WS_URL = "wss://ws.derivws.com/websockets/v3";
const DERIV_OPTIONS_API = "https://api.derivws.com";
const REQUEST_TIMEOUT_MS = 20000;
/** Hard safety cap: a single live stake can never exceed this. */
export const MAX_LIVE_STAKE = 50;
export const MAX_LIVE_DURATION_TICKS = 10;

type Json = Record<string, unknown>;

type Waiter = {
  resolve: (value: Json) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

export function isLiveTradingAllowed(): boolean {
  return ENV.liveTradingEnabled && (ENV.derivToken.length > 0 || ENV.derivPat.length > 0);
}

export function isPatMode(): boolean {
  return ENV.derivPat.length > 0 && ENV.derivToken.length === 0;
}

async function derivOptionsFetch(path: string, init: RequestInit = {}): Promise<Json> {
  if (!ENV.derivPat || !ENV.derivAppId) throw new Error("Deriv PAT credentials are not configured");
  const response = await fetch(`${DERIV_OPTIONS_API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${ENV.derivPat}`,
      "Deriv-App-ID": ENV.derivAppId,
      ...(init.headers ?? {}),
    },
  });
  const body = (await response.json().catch(() => ({}))) as Json;
  if (!response.ok) {
    const message = (body.error as { message?: string } | undefined)?.message
      ?? (body.message as string | undefined)
      ?? `Deriv request failed (${response.status})`;
    throw new Error(message);
  }
  return body;
}

export type PatAccount = { id: string; currency: string; balance: number | null; isDemo: boolean };

/** List the trading accounts attached to the PAT (REST). */
export async function listPatAccounts(): Promise<PatAccount[]> {
  const result = await derivOptionsFetch("/trading/v1/options/accounts");
  const raw = Array.isArray(result.data) ? result.data : Array.isArray(result) ? result : [];
  return raw
    .map((account: Json) => {
      const balance = Number(account.balance);
      return {
        id: String(account.account_id ?? ""),
        currency: String(account.currency ?? "USD"),
        balance: Number.isFinite(balance) ? balance : null,
        isDemo: String(account.account_type ?? "").toLowerCase() === "demo",
      };
    })
    .filter((account: PatAccount) => account.id.length > 0);
}

/** The Options API issues a single-use, pre-authorized WebSocket URL per session. */
async function fetchPatWebSocketUrl(accountId?: string): Promise<string> {
  if (accountId) {
    const result = await derivOptionsFetch(`/trading/v1/options/accounts/${encodeURIComponent(accountId)}/otp`, { method: "POST" });
    const url = (result.data as { url?: unknown } | undefined)?.url;
    if (typeof url !== "string" || !url.startsWith("wss://")) throw new Error("Deriv did not return a trading WebSocket URL");
    return url;
  }
  const accounts = await listPatAccounts();
  const account = accounts.find((entry) => entry.isDemo) ?? accounts[0];
  if (!account?.id) throw new Error("No Deriv trading account was returned for this PAT");
  const result = await derivOptionsFetch(`/trading/v1/options/accounts/${encodeURIComponent(account.id)}/otp`, { method: "POST" });
  const url = (result.data as { url?: unknown } | undefined)?.url;
  if (typeof url !== "string" || !url.startsWith("wss://")) throw new Error("Deriv did not return a trading WebSocket URL");
  return url;
}

export class DerivSession {
  private socket: WebSocket | null = null;
  private reqId = 1;
  private waiters = new Map<number, Waiter>();
  private connecting: Promise<void> | null = null;
  private connectedAccountId: string | null = null;

  private async ensureConnected(accountId?: string): Promise<WebSocket> {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      // Switch accounts? In PAT mode each socket belongs to one account.
      if (!isPatMode() || !accountId || accountId === this.connectedAccountId) return this.socket;
      this.close();
    }
    if (this.connecting) {
      await this.connecting;
      return this.ensureConnected(accountId);
    }
    let settled = false;
    // PAT mode: each session needs a fresh one-time OTP websocket URL.
    const target = isPatMode() ? await fetchPatWebSocketUrl(accountId) : DERIV_WS_URL;
    const connecting = new Promise<void>((resolve, reject) => {
      const socket = new WebSocket(target);
      const failTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { socket.close(); } catch {}
        reject(new Error("Timed out connecting to the Deriv API."));
      }, REQUEST_TIMEOUT_MS);

      socket.onopen = () => {
        if (settled) return;
        settled = true;
        clearTimeout(failTimer);
        this.socket = socket;
        this.connectedAccountId = isPatMode() ? accountId ?? null : null;
        socket.onmessage = (event) => this.onMessage(String(event.data));
        socket.onclose = () => { this.socket = null; this.connectedAccountId = null; };
        resolve();
      };
      socket.onerror = () => {
        if (settled) return;
        settled = true;
        clearTimeout(failTimer);
        reject(new Error("Could not connect to the Deriv API."));
      };
    });
    this.connecting = connecting;
    try {
      await connecting;
    } finally {
      this.connecting = null;
    }
    return this.ensureConnected();
  }

  private onMessage(raw: string) {
    let data: Json;
    try {
      data = JSON.parse(raw) as Json;
    } catch {
      return;
    }
    const reqId = Number(data.req_id);
    const waiter = Number.isInteger(reqId) ? this.waiters.get(reqId) : undefined;
    if (!waiter) return;
    this.waiters.delete(reqId);
    clearTimeout(waiter.timer);
    const error = data.error as { message?: string } | undefined;
    if (error?.message) {
      waiter.reject(new Error(String(error.message)));
      return;
    }
    waiter.resolve(data);
  }

  private async request(payload: Json, accountId?: string): Promise<Json> {
    const socket = await this.ensureConnected(accountId);
    if (socket.readyState !== WebSocket.OPEN) throw new Error("The Deriv connection is not open.");
    const reqId = this.reqId++;
    return new Promise<Json>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters.delete(reqId);
        reject(new Error("The Deriv API did not respond in time."));
      }, REQUEST_TIMEOUT_MS);
      this.waiters.set(reqId, { resolve, reject, timer });
      try {
        socket.send(JSON.stringify({ ...payload, req_id: reqId }));
      } catch (error) {
        clearTimeout(timer);
        this.waiters.delete(reqId);
        reject(error instanceof Error ? error : new Error("Failed to send request."));
      }
    });
  }

  async authorize(token: string): Promise<Json> {
    return this.request({ authorize: token });
  }

  async balance(): Promise<number> {
    const response = await this.request({ balance: 1 });
    const balance = (response.balance as { balance?: unknown } | undefined)?.balance;
    return Number(balance);
  }

  /** Place a Rise/Fall contract expiring in ticks. Returns the contract id and buy price. */
  async buyRiseFall(input: {
    symbol: string;
    direction: "rise" | "fall";
    stake: number;
    durationTicks: number;
    durationUnit?: "t" | "m";
    token: string;
    /** PAT mode: trade THIS account (OTP socket is per account). */
    accountId?: string;
  }): Promise<{ contractId: number; buyPrice: number }> {
    const stake = Math.min(MAX_LIVE_STAKE, Math.max(0.35, input.stake));
    const duration = Math.min(MAX_LIVE_DURATION_TICKS, Math.max(1, Math.round(input.durationTicks)));
    if (!isPatMode()) await this.authorize(input.token); // PAT sockets arrive pre-authorized
    const proposal = await this.request(
      {
        proposal: 1,
        amount: Number(stake.toFixed(2)),
        basis: "stake",
        contract_type: input.direction === "rise" ? "CALL" : "PUT",
        currency: "USD",
        duration,
        duration_unit: input.durationUnit ?? "t",
        // PAT OTP sockets use Deriv's new Options API schema; classic token
        // sockets use the legacy v3 schema. The market code itself is unchanged.
        ...(isPatMode() ? { underlying_symbol: input.symbol } : { symbol: input.symbol }),
      },
      input.accountId,
    );
    const proposalId = (proposal.proposal as { id?: unknown } | undefined)?.id;
    const askPrice = Number((proposal.proposal as { ask_price?: unknown } | undefined)?.ask_price);
    if (typeof proposalId !== "string" || !Number.isFinite(askPrice)) {
      throw new Error("The Deriv API returned an unusable price quote.");
    }
    const buy = await this.request({ buy: proposalId, price: askPrice }, input.accountId);
    const contract = buy.buy as { contract_id?: unknown; buy_price?: unknown } | undefined;
    const contractId = Number(contract?.contract_id);
    const buyPrice = Number(contract?.buy_price);
    if (!Number.isInteger(contractId) || contractId <= 0) {
      throw new Error("The Deriv API did not confirm the order.");
    }
    return { contractId, buyPrice: Number.isFinite(buyPrice) ? buyPrice : askPrice };
  }

  /** Ask once whether a contract has settled, and its realized profit. */
  async contractStatus(contractId: number, accountId?: string): Promise<{ sold: boolean; profit: number | null; canSell: boolean }> {
    const response = await this.request({ proposal_open_contract: 1, contract_id: contractId }, accountId);
    const contract = response.proposal_open_contract as
      | { is_sold?: unknown; is_valid_to_sell?: unknown; profit?: unknown; status?: unknown }
      | undefined;
    const sold = contract?.is_sold === true || contract?.status === "sold" || contract?.status === "won" || contract?.status === "lost";
    const profit = Number(contract?.profit);
    const canSell = contract?.is_valid_to_sell === true || contract?.is_valid_to_sell === 1 || contract?.is_valid_to_sell === "1";
    return { sold, profit: Number.isFinite(profit) ? profit : null, canSell };
  }

  /** Sell an open contract at the best currently available price. */
  async sellContract(contractId: number, token: string, accountId?: string): Promise<{ profit: number | null }> {
    if (!isPatMode()) await this.authorize(token);
    const beforeSell = await this.contractStatus(contractId, accountId);
    if (beforeSell.sold) throw new Error("This contract has already settled.");
    if (!beforeSell.canSell) throw new Error("Deriv does not allow this contract to be closed early.");
    await this.request({ sell: contractId, price: 0 }, accountId);
    const result = await this.contractStatus(contractId, accountId);
    return { profit: result.profit };
  }

  close() {
    if (this.socket) {
      this.socket.onclose = null;
      try { this.socket.close(); } catch {}
      this.socket = null;
    }
    for (const [, waiter] of this.waiters) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error("Connection closed."));
    }
    this.waiters.clear();
  }
}

let session: DerivSession | null = null;

export function getDerivSession(): DerivSession {
  if (!session) session = new DerivSession();
  return session;
}
