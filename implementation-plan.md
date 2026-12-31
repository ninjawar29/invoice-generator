# Invoice Generator: Implementation Plan

Source of truth: [spec.md](spec.md). The plan is split into phases, and each phase ends with something working that you can check. Do the phases in order.

---

## Phase 0: Accounts and setup (done by you)

1. **GitHub:** create an empty repo called `invoice-generator`.
2. **Supabase:** create two projects, `invoice-dev` and `invoice-prod`. For each one, note:
   - the project URL
   - the anon/publishable key
   - the service-role key (used only for tests and the Supabase CLI, never in the browser)
3. **Google OAuth:** in Google Cloud Console:
   1. Create an OAuth client of type "Web application".
   2. Add each Supabase project's callback URL as an authorized redirect URI.
   3. Paste the client ID and secret into Supabase → Auth → Providers → Google, in both projects.
4. **Vercel:** import the GitHub repo once it has code (Phase 1).

**Done when:** all of the above exist and their keys are stored in a password manager.

---

## Phase 1: Scaffold

1. Run `npx create-next-app@latest` with TypeScript, App Router, Tailwind, ESLint, `src/` dir and the `@/*` alias.
2. Run `npx shadcn@latest init`, then add these components:
   - `button`, `input`, `label`, `textarea`, `select`, `form`
   - `card`, `table`, `dialog`, `alert-dialog`, `dropdown-menu`
   - `badge`, `sonner` (toasts), `skeleton`, `separator`, `calendar`, `popover`
3. Install:
   - `@supabase/supabase-js`, `@supabase/ssr`
   - `zod`, `react-hook-form`, `@hookform/resolvers`
   - `@react-pdf/renderer`
   - `date-fns`
4. Install dev tools: `vitest`, `@playwright/test`, `prettier`, `supabase` (CLI).
5. Create the folder layout:
   ```
   src/
     app/
       (marketing)/page.tsx            landing
       login/  auth/callback/
       (app)/layout.tsx                auth guard + app shell (sidebar)
       (app)/dashboard/ invoices/ clients/ settings/ onboarding/
     components/ui/                    shadcn
     components/                       app components
     lib/supabase/{client,server}.ts
     lib/money.ts                      pure money math
     lib/validation/                   zod schemas
     lib/actions/                      server actions
     pdf/InvoiceDocument.tsx
   proxy.ts
   supabase/migrations/
   ```
6. Add `.env.example` with `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_SERVICE_ROLE_KEY`. Commit, push, connect the repo to Vercel, and set the prod env vars there.

**Done when:** the empty app runs locally and is deployed on Vercel.

---

## Phase 2: Database (Supabase migrations)

Write SQL migrations in `supabase/migrations/` and apply them with the Supabase CLI: run `supabase db push` against dev first, and against prod only on release.

1. Create the tables `profiles`, `clients`, `invoices` and `invoice_items` exactly as described in spec §5.
   - Add `CHECK` constraints: non-negative cents, quantity > 0, and valid enum values.
   - Add `UNIQUE (user_id, number)` on `invoices`.
   - Add indexes on `(user_id, status)`, `(user_id, due_date)` and `invoice_items(invoice_id)`.
2. **RLS:** enable it on every table, with `select/insert/update/delete` policies of `auth.uid() = user_id`.
3. **Trigger:** on insert into `auth.users`, create a `profiles` row.
4. **Function:** `create_invoice_number()` is `SECURITY INVOKER`. It runs `UPDATE profiles SET next_invoice_number = next_invoice_number + 1 ... RETURNING` and formats the result as prefix + zero-padded number. Concurrent requests can't get the same number.
5. **Storage:** create a private `logos` bucket. Policies allow access only to files under `${auth.uid()}/`.
6. Generate types with `supabase gen types typescript` → `src/lib/database.types.ts`.

**Done when:** tables exist in dev, and an RLS test (signed in as user A, querying user B's rows) returns nothing.

---

## Phase 3: Authentication

1. Create `lib/supabase/server.ts` (`createServerClient` with Next's `cookies()`) and `lib/supabase/client.ts` (`createBrowserClient`), following the official @supabase/ssr Next.js guide.
2. `proxy.ts` refreshes the session on every request and redirects signed-out users away from `(app)` routes to `/login`.
3. `/login` offers "Continue with Google" and a magic-link email field. Both use the PKCE flow and redirect to `/auth/callback`.
4. `/auth/callback` exchanges the code for a session, then redirects to `/onboarding` if `onboarded_at` is null and to `/dashboard` otherwise.
5. `(app)/layout.tsx` calls `supabase.auth.getUser()` on the server. This second check is the real guard.
6. Add a sign-out button in the app shell.

**Done when:** you can sign in with Google and with a magic link, protected routes redirect when signed out, and sessions survive a page refresh.

---

## Phase 4: Onboarding and settings

1. `/onboarding` form: business name or full name, and email (required). Saving sets `onboarded_at`.
2. `/settings` form covers all profile fields: address, phone, payment instructions, default notes, default tax %, payment terms, invoice prefix.
3. Logo upload:
   - The browser checks the file first: PNG/JPG, 2 MB max.
   - It uploads to `logos/${uid}/logo.<ext>` and saves `logo_path`.
   - Settings shows a preview using a signed URL, plus a "Remove logo" button.
4. Server Actions validate every form with Zod and show toasts on success or failure.

**Done when:** a new user is forced through onboarding once, and settings persist.

---

## Phase 5: Clients

1. `/clients`: a table of clients that aren't archived, with search (`?q=`, kept in the URL). It has an empty state with a "Add your first client" call to action.
2. Create and edit happen in a dialog or a dedicated page. Fields: name (required), company, email, address, notes.
3. "Delete" opens a confirmation dialog, then sets `archived_at`. Add a "Show archived" toggle and a "Restore" action.
4. `/clients/[id]` shows the client's details and their invoices.

**Done when:** you can create, edit, archive and restore clients, and the list's empty, loading and error states all work.

---

## Phase 6: Money module (do this before the invoice UI)

1. `lib/money.ts` contains pure functions:
   - `lineTotal(qtyHundredths, unitCents)`
   - `subtotal(items)`
   - `discountCents(subtotal, type, value)`
   - `taxCents(afterDiscount, rateBps)`
   - `totals(...)`
   - `formatUSD(cents)`
   - `parseUSD(input)`
2. Rounding: round half up to the nearest cent at each line, at the discount and at the tax. A discount is clamped so it can never exceed the subtotal.
3. Vitest tests cover:
   - zero items
   - fractional quantities
   - 100% discount
   - a fixed discount larger than the subtotal
   - 0% and 8.875% tax
   - very large values
   - formatting

**Done when:** `npm test` passes with thorough coverage of `money.ts`.

---

## Phase 7: Invoices

1. **Editor** (`/invoices/new`, `/invoices/[id]/edit`):
   - react-hook-form with `useFieldArray` for line items: add, remove, reorder.
   - Pick a client, or create one inline.
   - Issue date defaults to today. Due date defaults to today + payment terms.
   - Discount and tax fields, with tax defaulting from the profile.
   - Notes default to `default_notes`.
   - Totals update live in the browser using `money.ts`.
2. **Server Actions:**
   - `createInvoice` assigns the number through the database function, snapshots the client and business details, recalculates totals on the server, and inserts the invoice and its items together.
   - `updateInvoice` rejects the update unless the status is `draft`, then replaces the items and recalculates.
   - `markSent`, `markPaid`, `revertToDraft`, `duplicateInvoice` (copies as a new Draft with a new number).
   - `deleteInvoice` works on **Drafts only**. That's a new assumption: Sent and Paid invoices are kept as records.
3. **Duplicate submissions:** the submit button is disabled while a save is pending, and the Server Action is safe to run twice. Creating an invoice uses a client-generated idempotency key stored on the row, with a unique constraint.
4. **`/invoices` list:**
   - Status filter tabs (All, Draft, Sent, Overdue, Paid) and a client filter, both stored in the URL as `?status=&client=`.
   - Sorted by issue date.
   - Empty state.
   - "Overdue" is calculated with the browser's local date, which is sent as a parameter.
5. **`/invoices/[id]`:** a read-only view styled like the PDF, a status badge, and action buttons that depend on the status.

**Done when:** the full lifecycle works, Sent invoices can't be edited even through a direct Server Action call, and numbering has no gaps or duplicates under normal use.

---

## Phase 8: PDF

1. `src/pdf/InvoiceDocument.tsx` uses `@react-pdf/renderer` components. It has:
   - one clean layout
   - the logo in the top-left
   - business and client blocks taken from the **snapshots**
   - a line-items table, totals, notes and payment instructions
2. Register one font family, for example Inter as TTF, bundled in the repo.
3. `app/(app)/invoices/[id]/pdf/route.ts`:
   - Uses `runtime = 'nodejs'`.
   - Loads the invoice through the user's Supabase client, so RLS applies.
   - Downloads the logo bytes from Storage.
   - Calls `renderToBuffer`.
   - Returns the response with `Content-Disposition: attachment; filename="INV-0001.pdf"`.
4. If the logo can't be fetched, the PDF still renders without it. The error is logged.

**Done when:** the PDF downloads in production on Vercel, looks right, and returns 404 for another user's invoice.

---

## Phase 9: Dashboard

1. Stat cards:
   - **Outstanding:** sum of Sent invoices
   - **Overdue:** sum and count
   - **Paid this month**
2. A table of the 5 most recent invoices, and a "New invoice" button.
3. Empty state for brand-new users that leads to: add a client → create an invoice.

**Done when:** the numbers match the invoice list for a seeded test account.

---

## Phase 10: Landing page and SEO

1. `/`: hero, three feature points, a "Get started" call to action, and a footer.
2. Use `metadata` and Open Graph tags (title, description, OG image), plus `robots.ts` and `sitemap.ts` listing only `/`.
3. `(app)` routes set `robots: { index: false }`.

**Done when:** a Lighthouse SEO score of at least 90 on `/`, and app pages aren't indexable.

---

## Phase 11: Tests and CI

1. **Playwright end-to-end tests** against the Supabase dev project:
   - Sign-in: a test helper uses the service-role key to call `auth.admin.generateLink`, then visits the magic link. No real email is sent.
   - Flow: onboarding → create client → create invoice → Mark as Sent → editing is blocked → download PDF (check the content type and size > 0) → Mark as Paid.
2. **GitHub Actions** on every pull request: `lint`, `tsc --noEmit`, `vitest`. Playwright also runs on PRs, with secrets stored in GitHub.
3. Polish pass on loading and error states:
   - `loading.tsx` with skeletons
   - `error.tsx` boundaries
   - `not-found.tsx`
   - a toast whenever a Server Action fails

**Done when:** CI is green and branch protection on `main` requires it to pass.

---

## Phase 12: Production release

1. Apply the migrations to `invoice-prod` and set Vercel's production env vars.
2. Set the prod Supabase Auth → URL configuration: site URL = the Vercel domain, and redirect URLs = `/auth/callback`.
3. Smoke-test production: sign in with Google, then create, download and pay one invoice.
4. Optional: connect custom SMTP (for example Resend) so magic links aren't limited by Supabase's built-in email sender.

---

## v1 definition of done

- [ ] Every flow in spec §2 works in production.
- [ ] RLS is verified: one user can never read or change another user's data, through the UI, Server Actions or the PDF route.
- [ ] Sent and Paid invoices can't be edited, and this is enforced on the server.
- [ ] Money math tests pass, and the totals on screen match the PDF exactly.
- [ ] CI is green: lint, types, unit tests and end-to-end tests.
- [ ] Every list has empty, loading and error states.

## New assumptions added in this plan
- Only **Draft** invoices can be deleted. Sent and Paid invoices are kept as records.
- Creating an invoice uses an idempotency key to prevent duplicates from double submits.
- End-to-end tests sign in with a magic link generated through the admin API.
- Invoice PDFs use one bundled font, Inter.
