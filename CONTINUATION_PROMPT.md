# Continuation prompt for the receiving Manus account

Continue the Tickwise website from the attached `tickwise-handoff.zip`. First read `HANDOFF.md`, `TODO.md`, and `SOURCES.md`. Treat the ZIP as source code only: do not expect or attempt to access the original Manus project, original database, original Git history, admin-email value, or any unshared credentials.

Initialize a fresh managed WebDev website in this Manus account and restore the included source into it. Enable the destination project’s Server and Database capabilities; configure Supabase Google OAuth, email/password delivery, the protected `TICKWISE_ADMIN_EMAIL` for this account’s sole admin only, and the session/database environment. Apply the included migration and keep secrets out of the browser bundle and repository.

The website is intended to be private to the configured admin email. Preserve the server-side page gate, Supabase identity verification, `HttpOnly; Secure; SameSite=None` session cookie, exact admin-email check for Google and email/password, no-store/noindex page responses, disabled analytics, and fail-closed behavior. The USD balance and risk percentage must stay in browser memory only and must never be sent to the server or stored. Keep Deriv use to unauthenticated public market data; do not add account tokens, trading APIs, or real order execution. SMA signals are descriptive indicators, not next-tick predictions.

Verify unauthenticated `/` redirects to `/login`, `/login` returns the app shell, `/api/health` returns 200, and only the allowlisted admin email can sign in through Google or email/password before treating login as complete.

Do **not** publish, expose a public link, connect the original database, change the admin identity, or overwrite any existing destination project without asking the user first. Verify both configured sign-in methods before treating login as complete. Wait for explicit approval in this Manus account before publication.
