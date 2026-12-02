// Platform values are read at use time.
export const ENV = {
  // Self-hosted login: the single admin account, defined by protected settings.
  get adminEmail() { return process.env.TICKWISE_ADMIN_EMAIL ?? ""; },
  get adminPassword() { return process.env.TICKWISE_ADMIN_PASSWORD ?? ""; },
  get adminPasswordHash() { return process.env.TICKWISE_ADMIN_PASSWORD_HASH ?? ""; },
  get sessionSecret() { return process.env.TICKWISE_SESSION_SECRET ?? ""; },
  // Live trading is opt-in twice: a protected server setting must hold the
  // account's own Deriv credentials, and TICKWISE_LIVE_TRADING must be "1".
  // Without both, every bot stays in demo mode.
  // Two credential styles are supported:
  //  - Classic API token (created on deriv.com) -> TICKWISE_DERIV_API_TOKEN
  //  - Personal Access Token for the Options API -> DERIV_PAT (+ DERIV_APP_ID)
  get derivToken() {
    const token = process.env.TICKWISE_DERIV_API_TOKEN ?? "";
    return token.startsWith("pat_") ? "" : token; // PATs are handled separately
  },
  get derivPat() {
    const direct = process.env.DERIV_PAT ?? "";
    if (direct.startsWith("pat_")) return direct;
    const alt = process.env.TICKWISE_DERIV_API_TOKEN ?? "";
    return alt.startsWith("pat_") ? alt : "";
  },
  get derivAppId() { return process.env.DERIV_APP_ID ?? ""; },
  // Optional: pin the PAT to one specific account id (e.g. the Options demo).
  // When unset, the client picks the account in the Live dialog.
  get derivAccountId() { return process.env.TICKWISE_DERIV_ACCOUNT_ID ?? ""; },
  get liveTradingEnabled() { return process.env.TICKWISE_LIVE_TRADING === "1"; },
  get isProduction() { return process.env.NODE_ENV === "production"; },
  // LOCAL PREVIEW ONLY: with NODE_ENV=development AND TICKWISE_DEV_BYPASS=1,
  // the auth gate is bypassed so the dashboard can be inspected without
  // configured credentials. This can never activate in production deploys.
  get devBypass() {
    return process.env.NODE_ENV !== "production" && process.env.TICKWISE_DEV_BYPASS === "1";
  },
};
