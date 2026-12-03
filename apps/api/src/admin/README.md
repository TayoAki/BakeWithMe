# Admin area

The operator's view of the product: who signed up, what each workspace does, what it costs, and the controls a
closed beta needs. It is written so the same code serves a different product.

## What is generic

- `admin.ts`: people, workspaces, cost, sign-up control (open, invite code, closed), invite codes, password reset
  links, disabling an account, suspending a workspace, bug reports, and a log of every operator action.
- `apps/web/src/admin/`: the screens. They draw whatever counters and funnel steps the server sends.
- `db/migrations/019_admin.sql`: the tables. None has a tenant; only the owner database role can read them.

These rely on a few things the base already has: `users`, `workspaces`, `members`, `sessions`, `audit_events`
(for "last active"), `usage_entries` (for cost) and `bug_reports`.

## What is specific to this product

Only `vertical.ts`. To use the admin area for another industry, rewrite that one file:

| Part | What to put there |
|---|---|
| `product` | The product's name. |
| `counters` | What a customer does with the product, one SQL query each, returning `(workspace_id, n)`. |
| `funnel` | The steps from signing up to getting value, in order, each returning the workspaces that reached it. |
| `costKinds` | Plain names for the `kind` values the product writes to `usage_entries`. |
| `connection` | The outside account shown beside a workspace, if the product connects to one. |

## Who can open it

Accounts whose email is listed in the `ADMIN_EMAILS` environment variable (comma-separated). There is no way to
become an operator from inside the app, and the assistant cannot call these routes.

## What cost means here

Cost is the sum of `usage_entries.cost_usd`: metered spend the product records as it happens (AI calls, rendering,
imports). Fixed bills such as hosting or a third-party subscription are not in it.
