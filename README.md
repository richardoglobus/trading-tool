# Tickwise — Deriv Market Analyzer

React / Express / tRPC / Drizzle starter, adapted from the Sandbox web-db-user template.

- The private admin login supports Google OAuth and email/password through Supabase Auth. Configure the Google provider and Supabase URL/key for Google sign-in, and configure Supabase email delivery for account confirmation and password recovery. Both methods enforce the exact `TICKWISE_ADMIN_EMAIL` allowlist.
- `pnpm dev`: development server; honors `PORT` (default 3000).
- `pnpm build` / `pnpm start`: build and serve `dist/index.js` and `dist/public/`.
- `pnpm db:migrate`: apply checked-in migrations. `pnpm db:push`: generate and apply new schema changes.
- `pnpm check` / `pnpm test`: types and application tests.

Start with the Webdev skill's default-template guide. Platform login, storage, payments and service contracts live in its shared references; read the relevant capability before extending its helper.

`server/_core/publicConfig.ts` exposes only named public runtime values. Private keys stay server-side. The platform serves managed `/manus-storage/` assets; the application does not register a second proxy.

Platform configuration is readable and editable through `webdev.config`. Default settings are initial values, not enforced constraints. The agent may modify the files, commands and configuration or follow the flexible guide for another stack.
