// Platform values are read at use time.
export const ENV = {
  // Self-hosted login: the single admin account, defined by protected settings.
  get adminEmail() { return process.env.TICKWISE_ADMIN_EMAIL ?? ""; },
  get adminPassword() { return process.env.TICKWISE_ADMIN_PASSWORD ?? ""; },
  get adminPasswordHash() { return process.env.TICKWISE_ADMIN_PASSWORD_HASH ?? ""; },
  get sessionSecret() { return process.env.TICKWISE_SESSION_SECRET ?? ""; },
  // Live trading is opt-in twice: a protected server setting must hold the
  // account's own Deriv API token, and TICKWISE_LIVE_TRADING must be "1".
  // Without both, every bot stays in demo mode.
  get derivToken() { return process.env.TICKWISE_DERIV_API_TOKEN ?? ""; },
  get liveTradingEnabled() { return process.env.TICKWISE_LIVE_TRADING === "1"; },
  get isProduction() { return process.env.NODE_ENV === "production"; },
  // LOCAL PREVIEW ONLY: with NODE_ENV=development AND TICKWISE_DEV_BYPASS=1,
  // the auth gate is bypassed so the dashboard can be inspected without
  // configured credentials. This can never activate in production deploys.
  get devBypass() {
    return process.env.NODE_ENV !== "production" && process.env.TICKWISE_DEV_BYPASS === "1";
  },
};
