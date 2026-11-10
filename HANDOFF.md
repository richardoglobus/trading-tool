# Tickwise project handoff

This bundle is a source snapshot for a **new, separate Manus account/project**. It includes the website source, dependency lockfile, production Dockerfile, database schema/migration, route manifest, Deriv source notes, and this handoff documentation. It intentionally excludes `.git` history, `node_modules`, build output, `.env` files, credentials, the original account’s admin email, and all managed database contents.

## Current state at handoff

The project contains the Deriv public tick analyzer, 5/20 SMA indicator, paper-only simulator, client-side USD balance sizing, Google and email/password sign-in through Supabase Auth, a server-side private-page gate, and the single-admin email allowlist. The destination project must provide its own Supabase Auth project, Google OAuth provider, database, session secret, and protected `TICKWISE_ADMIN_EMAIL`. Supabase email delivery must be configured for account confirmation and password recovery. None of those account-specific settings or the original database are copied here.

`pnpm check` and `pnpm build` passed in the source project. Google sign-in requires the destination's Supabase provider, Google OAuth client, and admin-email allowlist to be configured before it can be verified.

## Import into another Manus account

1. Download this ZIP, then sign in to the destination Manus account and start a new website/WebDev task.
2. Upload the ZIP to that task and also provide `CONTINUATION_PROMPT.md`. Ask Manus to create a **new** managed WebDev website and restore the files into it. Do not attach or reuse the original account’s database or credentials.
3. Enable the new project’s managed **Server** and **Database** capabilities when asked. These are required for server-side sessions and the user table.
4. Configure Google as a Supabase Auth provider using a Google OAuth client. Set the Google redirect URI to the Supabase project's `/auth/v1/callback`, add the deployed site URL and `/auth/callback` to Supabase's allowed redirect URLs, and configure Supabase email delivery for email/password signup and recovery. Configure `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `TICKWISE_PUBLIC_URL`, `MANUS_JWT_SECRET`, `DATABASE_URL`, and `TICKWISE_ADMIN_EMAIL` in the protected Render environment. The allowlisted email must be the admin email for either sign-in method.
5. In the new project directory, install from the lockfile and apply the included migration: `pnpm install --frozen-lockfile`, then `pnpm db:migrate`. Run `pnpm check` and `pnpm build`. Start Preview with the project’s server command (`pnpm dev` in this template).
6. Verify unauthenticated `/` redirects to `/login`, only the allowlisted admin account can reach the dashboard through either sign-in method, `/api/health` remains available to the hosting health check, and the balance input is not transmitted or persisted. Keep the site unpublished until the destination account explicitly approves publication.

The app needs server-side values such as `MANUS_JWT_SECRET`, `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `TICKWISE_PUBLIC_URL`, and `TICKWISE_ADMIN_EMAIL`. Configure these in protected Render settings; store the Google OAuth client secret in Supabase's Google provider settings, never in the app bundle. For local development, set `TICKWISE_PUBLIC_URL=http://localhost:3000` and add localhost to the Supabase redirect allowlist. Password reset and signup confirmation emails also require working Supabase email delivery (preferably custom SMTP for production). The Deriv quote feed is public and requires no Deriv API token. Tickwise does not place orders or predict the next tick.

## GitHub and project access

This ZIP does **not** grant access to the original Manus project, its canonical repository, or its database. The original project’s configured Git provider is Manus—not GitHub—and `.git` history is deliberately excluded. The destination account therefore needs its own WebDev project and its own source-control connection.

If the destination owner wants a private GitHub repository, create an empty repository under an account they control, restore the files into a local checkout, then—if that directory has no `.git` directory—run:

```bash
git init -b main
git add .
git commit -m "Import Tickwise handoff"
git remote add origin https://github.com/OWNER/REPOSITORY.git
git push -u origin main
```

Replace `OWNER/REPOSITORY` with the destination repository. Alternatively, connect the new WebDev project to that private repository through the destination account’s GitHub integration and follow Manus’s checkpoint flow. The original Manus repository will remain inaccessible unless its owner separately configures a supported sharing/transfer path.

## Running outside Manus

The project uses Node.js 22 and pnpm 10.18.0. A local frontend/server process can be started with `pnpm dev`, but Google sign-in and database-backed sessions require valid Supabase and database configuration. A plain local checkout without those values will not provide a working private sign-in. Never put the admin email allowlist, session secret, database URL, Google client secret, or other OAuth secrets in client-side files.
