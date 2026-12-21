# Attendags

Attendags is a responsive attendance and payment tracker for a boss, employees, supervisors, and a master administrator. It supports attendance submission and approval, payment tracking, notifications, activity logs, and role-based access.

## Technology

- Next.js, React, TypeScript, and Tailwind CSS
- Cloudflare Workers and Pages, D1, and Durable Objects
- WebSockets and browser push notifications

## Local setup

Requirements are Node.js 22.19 or later and npm.

```sh
npm ci
npm run db:migrate
npm run db:seed-master -- local-admin
npm run preview
```

The seed command prompts for a password and creates a master account in local D1. Open the local address printed by the preview command. Create other accounts from the master dashboard.

## Cloudflare setup

Create a D1 database and a private Standard R2 bucket in your own Cloudflare account. Copy `wrangler.jsonc` to `wrangler.production.jsonc` and fill in the database ID and R2 bucket name in the private copy. The production configuration is ignored by Git. The Worker configuration defines the Durable Object bindings and migrations.

Push notifications require a VAPID key pair. Configure `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` as Worker secrets, or use an ignored `.dev.vars` file for local development. Generate a new key pair for your environment and never commit private keys.

```sh
npx wrangler secret put VAPID_PUBLIC_KEY
npx wrangler secret put VAPID_PRIVATE_KEY
npx wrangler d1 migrations apply attendags --remote --config wrangler.production.jsonc
npx opennextjs-cloudflare build
```

Deploy the Worker with `npx wrangler deploy --config wrangler.production.jsonc`. The Pages project in `cloudflare-pages` forwards requests to the Worker through its APP service binding. Set the service name in `cloudflare-pages/wrangler.jsonc` to match your Worker, then deploy the Pages project from that directory using Wrangler. Provision a master account in the target database securely before allowing sign-in.

## Verification

```sh
npm test
npm run typecheck
npm run lint
npm run build
```

See `THIRD_PARTY_NOTICES.md` for third-party attribution.
