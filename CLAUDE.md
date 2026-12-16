# GroundApp website (groundapp.live)

- `site/` is exactly what gets deployed. Never put notes, scripts, send logs or subscriber data in it.
- `functions/` holds Cloudflare Pages Functions (signup API, unsubscribe, host redirects).
- `lib/` holds shared code for the functions, including the welcome email (`lib/welcome.js`). Local secrets go in `.dev.vars` (gitignored).
- Deploy: commit + push to main, then `./scripts/deploy.sh` (Cloudflare Pages project `groundapp`, direct upload, no git integration).
- Writing rules: no em dashes, casual and direct. The product is spelled GroundApp.
- Brand: Obsidian #1A110E, Bone #E8DDD0, Golden Hour #C4935A, Amber #D4A574, Driftwood #A89585. Type "G1" (2026-10-15): Source Serif 4 for display (Light, opsz 60, caps) and body, Source Code Pro for data only, self-hosted in `site/assets/fonts/` with OFL texts. No Fraunces, no italic.

## Design rules
- Read `DESIGN.md` (art direction, type reasons, palette, motion budget, the pacer) and `DESIGN-BANS.md` (studio ban list) before changing any page.
- Any visual work runs through the `studio-site-design` skill: deal directions, build, then `python3 ~/.claude/skills/studio-site-design/check-tells.py site --design-md DESIGN.md` and screenshots at 1440 and 390.
- `design-options/` holds hero option files for review only. It is outside `site/`, so it never deploys.
- JS and CSS filenames are versioned (`pacer-v7.js`, `home-v2.js`, `home-v4.css`, `breath-figure-v1.js`, `figure-v1.js`; unused since the hero figure: `hero-shader-v1.js`, `shader-hero-v1.js`, `shaders/breath-v1.frag`): bump the number when editing (7-day edge cache).

## Optional website usage analytics

- `site/js/usage-v1.js` measures canonical pages, normalized link destinations, coded campaign sources, and foreground active seconds only after Accept. Decline, unanswered consent, Do Not Track, and Global Privacy Control prevent optional collection. Usage preferences in the footer can withdraw consent.
- Active time means visible, focused, and recently active, with a 60-second idle cutoff. Random sessions expire after 30 idle minutes. Sessions are not people and are not website-to-install identity tracking.
- `/api/usage` validates origin, privacy headers, content type, a 4096-byte body limit, and curated route and attribution allowlists. It does not store full URLs, arbitrary query values, referrer paths, IP addresses, email addresses, form text, or feeling selections.
- `/api/admin/usage?days=7|30|90` uses the existing Cloudflare Access JWT and email allowlist. The dashboard reports consented pages, journeys, sources, links, and active time separately from Cloudflare totals, Meta ads, App Store taps, and Apple downloads. Native app PostHog usage is not shown here.
- New blog routes must be deliberately registered in both usage allowlists before the blog build succeeds. Keep that production preflight rather than adding source-text equality tests.
- Local verification: `node --test test/ scripts/usage.test.mjs scripts/asc.test.mjs`. The SQL regression script can run against a disposable PostgreSQL database after `db/2026-10-20_groundapp_usage.sql`; never run it against customer data.

### Release prerequisites

This analytics update is local until a separate release is approved. Do not deploy, push to main, or apply a live migration merely because local checks pass.

1. Apply `db/2026-10-20_groundapp_usage.sql` to the intended website Supabase project. Raw tables use private RLS and service-role-only ingestion/reporting/pruning RPCs.
2. Deploy the updated existing `workers/asc-sync` Worker so its daily job prunes usage older than 90 days. Local logs or the report window are not a substitute for database retention.
3. Configure a durable Cloudflare edge rate limit or WAF rule for `/api/usage` before enabling production collection. The collector's strict validation is not a durable rate limiter.
4. After explicit approval, follow the existing commit, push, and manual Pages deployment process. Smoke consent, ingestion, authenticated reports, and retention in the deployed environment.
5. Coordinate publication of the updated privacy disclosure with the app/site release. Private signed-in check-in and plan-text sync is not optional product analytics or an Aura request log; do not retain an on-device-only promise or let declining AI imply that signed-in history stops syncing.
