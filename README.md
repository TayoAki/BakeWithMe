# RealtorOS (thin MVP)

A workspace for a solo real estate agent. The agent asks Shebly for an outcome ("Handle Oak Street this
week"), Shebly drafts three Instagram posts for the listing, the agent approves the batch once, and the
posts publish on schedule with the links saved as receipts. Work continues with the browser closed.

This repository holds the thin MVP from the rebuild plan: flows F01–F08, F23, F24, F25, F27, F29 and F30.
Paid checkout (F28) is not built.

## What is in the box

| Area | Where | Notes |
|---|---|---|
| Web app | `apps/web` | React + TypeScript + Vite |
| API | `apps/api/src/server.ts` | Fastify. Sessions, workspace membership check on every request, SSE stream with replay |
| Worker | `apps/api/src/worker.ts` | Graphile Worker on Postgres: run steps, scheduled publishing, reconciliation, backup sweep, digest |
| Delivery ledger | `apps/api/src/modules/delivery.ts` | Approval hash, claim, provider ids saved immediately, reconcile before any retry |
| Runs | `apps/api/src/modules/runs.ts` | Launch state machine; each step's result is saved before the next |
| Shebly | `apps/api/src/modules/chat.ts` | Known commands are routed without a model; the model only classifies and writes copy |
| Listings | `apps/api/src/modules/listings.ts` | Import by link or by hand, fact provenance, photo rights, revisions |
| Campaign | `apps/api/src/modules/campaign.ts` | Three drafts, caption checks against verified facts, template rendering |
| Providers | `apps/api/src/providers` | `instagram.ts` (live Meta API) and `sandbox.ts` (simulated account with fault injection) |
| Operator CLI | `apps/api/src/ops.ts` | Runs needing attention, trace, kill switch, reconcile, privacy export/delete, migration |
| Schema | `db/migrations` | Every tenant table has `workspace_id` and a row level security policy |

## Run it locally

Needs Node 20+ and PostgreSQL 14+.

```bash
cp .env.example .env
```

```bash
npm install
```

Create the roles, database and tables (the admin URL is only used for this step):

```bash
DATABASE_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres npm run db:setup
```

Then start the three processes, each in its own terminal:

```bash
npm run dev:api
```

```bash
npm run dev:worker
```

```bash
npm run dev:web
```

Open http://localhost:5173, sign up, and connect the simulated Instagram account in Settings.

## Tests

```bash
npm test
```

The suite creates and drops its own database (`realtoros_test`) and covers the acceptance checks in the plan:
all three posts publish exactly once through the queue after a worker restart; a timeout after the provider
accepted a post, a timeout before it, and a worker crash mid-publish never produce a second post; an edit
withdraws the approval it affects; skipped and repeated daylight-saving times are refused; tenant isolation
on reads, writes, the event stream and media; kill switch, pause and cancel; notification dedupe; privacy
export and delete; shadow import.

## Two database roles

- `realtoros_owner` owns the schema and the queue. Migrations, the worker's queue access, the sweep and the
  operator CLI use it.
- `realtoros_app` is what the API and every job handler use for tenant data. It is subject to row level
  security, sets `app.workspace_id` per transaction, cannot read or change the queue, and cannot update or
  delete audit or event rows. It can add only the three known jobs, through `enqueue_job`.

## Going live with Instagram

`PROVIDER_MODE=sandbox` uses a simulated account so everything can be developed and tested without Meta.
For a real account set `PROVIDER_MODE=instagram`, `INSTAGRAM_APP_ID` and `INSTAGRAM_APP_SECRET`, and add
`<PUBLIC_BASE_URL>/api/connections/instagram/callback` as a redirect URI in the Meta app.

**The live adapter has not been run against Meta.** It follows the documented Instagram API with Instagram
Login (container, publish, permalink), but it needs a Meta app with `instagram_business_content_publish`
approved and a professional test account before the pilot gate in the plan can be called met. Instagram
must also be able to fetch the image URLs, so use `STORAGE_DRIVER=s3` (for example Cloudflare R2) or a
public `PUBLIC_BASE_URL` in that mode.

## Model

Set `OPENROUTER_API_KEY` to have captions and unclear requests handled by the model named in `FAST_MODEL`.
Without a key Shebly uses deterministic templates and routing. Either way a caption is rejected if a price,
bedroom, bathroom, size or street address in it does not match the verified listing.

## Operator runbook (thin MVP)

Set `OPERATOR=<your name>` so the audit log records who acted.

```bash
npm run ops -- runs --attention
```

```bash
npm run ops -- trace <runId>
```

```bash
npm run ops -- kill-switch <workspaceId> on
```

```bash
npm run ops -- reconcile <deliveryId>
```

```bash
npm run ops -- privacy list
```

```bash
npm run ops -- privacy export <requestId>
```

```bash
npm run ops -- privacy delete <requestId> --confirm
```

Alerts (`due_lag`, `stale_claim`, `delivery_unknown`, `step_failed`, `connection_expiring`,
`budget_threshold`) are JSON lines on the worker's stderr with the workspace, run and delivery ids. Set
`ALERT_WEBHOOK_URL` to also receive them as POSTs.

### Moving a pilot workspace (F29)

The previous RealtorOS code was not available when this was built, so the importer reads a neutral snapshot
format documented at the top of `apps/api/src/modules/migration.ts`. Map the old export to that shape, then:

```bash
npm run ops -- migrate import snapshot.json <workspaceId>
```

```bash
npm run ops -- migrate cutover <batchId>
```

Import is a shadow: history and receipts are kept, and scheduled posts stay owned by the old system, so the
new worker never sends them. Cutover cancels those imported schedules and asks the agent to approve them
again here, because an approval given in the old system does not cover this one. `migrate rollback` turns
the workspace kill switch on and hands publishing back.

## Thin by decision

These are deliberately reduced in the MVP and complete in V1: the Instagram grid is view-only; export and
deletion are requested in Settings and run by the operator; usage is metered and shown, with an operator
alert at a threshold but no automatic caps; operations are alerts, logs and the CLI rather than a console.
Not thinned: tenant isolation, approval hashing, the delivery ledger, reconciliation, pause and kill switch.

## Known gaps

- No rate limiting on the API or sign-in, and no email verification or password reset.
- Shebly's replies arrive whole with progress lines; token-by-token streaming is not implemented.
- Listing import reads structured data and page metadata. Sites that render only with scripts or that block
  automated fetches need the facts and photos uploaded by hand. Only import pages you are allowed to use.

## Beyond the launch workflow

- **Design editor and content styles.** Every post is a design in the embedded editor (`apps/forme`). Settings → Content style picks the look for new posts; Review → Edit design changes one post. Set `CHROMIUM_PATH` so the server renders designs with the editor's own code.
- **Inbox.** Instagram messages and comments are brought in every few minutes, sorted, and given a suggested reply. Replies are sent only when the agent sends them, unless "Send simple answers for me" is turned on. The connection needs Instagram's messages and comments permissions; publishing works without them.
- **Leads and buyer pages.** Public pages at `/p/<slug>` (link in bio, listing page, buyer quiz, guide) collect leads with consent. Only confirmed listings and rights-confirmed photos are shown.
- **Daily plan, recurring content, listing monitoring, weekly report.** The Today page lists what needs the agent; each listing can redraft posts on a schedule and watch its source page for changes; a report is written every Monday morning in the workspace's time zone.
