# Invoice Generator: v1 Spec

Status: agreed through the planning interview, 2026-12-31. This is the input for the implementation plan.

---

## 1. Product and scope

- **What:** a web app where freelancers manage their clients and create, track and download invoices as PDFs.
- **Who:** solo freelancers and contractors. One user owns all their own data. No teams, organizations or roles.
- **Purpose:** personal/portfolio project. Nothing in v1 should block adding paid features later.

### In v1
- A business profile, including a logo
- Clients: create, edit, archive
- Invoices with line items, an optional discount and an optional tax rate
- Statuses set by hand (Draft, Sent, Paid), with Overdue calculated automatically
- Server-generated PDF download
- A dashboard summary

### Out of v1
- Online payments (Stripe etc.)
- Sending email from the app
- Public share links
- Recurring invoices
- Quotes and estimates
- Expenses
- Currencies other than USD
- Languages other than English
- Templates other than the default one
- Dark mode
- A native mobile app
- Billing and paid plans

---

## 2. Core flows

1. **New visitor:** landing page → "Get started" → sign in with Google OAuth or an email magic link.
2. **First sign-in:** onboarding. Name/business name and email are required. Logo, address, phone and payment instructions are optional. Then → dashboard.
3. **Create an invoice:**
   1. Pick a client, or add one inline.
   2. Add line items.
   3. Set the discount and tax.
   4. Save as Draft.
   5. Download the PDF.
4. **Lifecycle:**
   - Draft → *Mark as Sent*. A Sent invoice is locked.
   - Sent → *Mark as Paid*.
   - A Sent invoice past its due date shows as **Overdue**. This is calculated, never stored.
   - To change a Sent invoice: *Revert to Draft* or *Duplicate*.
5. **Returning user:** the dashboard shows totals for outstanding, overdue and paid this month, plus recent invoices.

---

## 3. Pages and routes

| Public | Authenticated (protected) |
|---|---|
| `/`: landing page, with SEO metadata and Open Graph tags | `/onboarding` |
| `/login` | `/dashboard` |
| `/auth/callback`: OAuth and magic-link callback | `/invoices`, `/invoices/new` |
| | `/invoices/[id]`, `/invoices/[id]/edit` |
| | `/invoices/[id]/pdf`: route handler that returns `application/pdf` |
| | `/clients`, `/clients/[id]` |
| | `/settings`: business profile, logo, defaults, invoice prefix |

- Authenticated pages are `noindex`.
- Pages are protected in two places: by the Next.js proxy, which also refreshes the session, and by a server-side `getUser()` check in each protected layout or page.

---

## 4. UI

- Desktop-first. Mobile must work, but doesn't need to be polished.
- **shadcn/ui + Tailwind CSS** across the whole project.
- Light mode only. Theme tokens are kept so dark mode can be added later.
- Every list and form has loading, empty and error states.
- One clean invoice template that shows the user's logo.

---

## 5. Data model (Supabase Postgres)

Every table has `user_id`, and **Row Level Security** limits all access to `auth.uid() = user_id`.

### profiles (1:1 with `auth.users`)
- `id` (= auth user id)
- `business_name`, `full_name`, `email`, `address`, `phone`
- `logo_path`: path in Supabase Storage
- `payment_instructions`, `default_notes`
- `default_tax_rate`: basis points
- `default_payment_terms_days`
- `invoice_prefix`: default `INV-`
- `next_invoice_number`
- `onboarded_at`, `created_at`, `updated_at`

### clients
- `id`, `user_id`
- `name` (required), `company`, `email`, `address`, `notes`
- `archived_at`: set by "delete", which archives instead of removing the row
- `created_at`, `updated_at`

### invoices
- `id`, `user_id`, `client_id`
- `number`: text, **unique per `(user_id, number)`**
- `status`: `draft` | `sent` | `paid`
- `issue_date`, `due_date`
- `client_snapshot` (jsonb), `business_snapshot` (jsonb)
- `discount_type`: `none` | `percent` | `fixed`
- `discount_value`, `tax_rate` (basis points)
- `subtotal_cents`, `discount_cents`, `tax_cents`, `total_cents`
- `notes`, `sent_at`, `paid_at`, `created_at`, `updated_at`

### invoice_items
- `id`, `invoice_id`, `user_id`, `position`
- `description`
- `quantity`: numeric(10,2)
- `unit_price_cents`, `line_total_cents`

### Rules
- All money is **integer cents**, in USD only.
- Tax is one optional % per invoice. It's applied **after** the discount and added on top (tax-exclusive).
- Invoice numbers come from a Postgres function that increments `next_invoice_number` inside a transaction, so two invoices can never get the same number. Numbers are never reused.
- Overdue = `status = 'sent' AND due_date < today`, where "today" is the user's local date.
- A Sent or Paid invoice can't be edited. This is enforced on the server, not only in the UI.

---

## 6. Architecture

- **Next.js 16.x (App Router) + TypeScript.**
  - Server Components handle reads.
  - Server Actions handle writes, with **Zod** validation.
- **Supabase**, through `@supabase/ssr` (v0.10 or later) + `@supabase/supabase-js`:
  - Cookie-based sessions
  - The PKCE auth flow
  - Session refresh in `proxy.ts` (Next 16's replacement for `middleware.ts`)
- **Money math** lives in one shared module of pure functions. The server always recalculates totals and never trusts totals sent from the browser.
- **PDF:** `@react-pdf/renderer` v4.x, called from a Node.js route handler.
  - The handler fetches the logo from Supabase Storage.
  - Fonts are registered explicitly.
- **Logo uploads:**
  - Private Supabase Storage bucket with per-user folders and Storage RLS policies.
  - PNG/JPG only, 2 MB max.

### Which service owns what
| Service | Owns |
|---|---|
| Supabase | Auth, the Postgres database, logo storage |
| Vercel | Hosting, preview deploys, logs |
| GitHub | Source code, pull requests, CI (GitHub Actions) |

---

## 7. Environments, quality, operations

- **Environments:**
  - Local dev, using the Supabase **dev** project.
  - Vercel preview deploys for each pull request.
  - Production deploys from `main`, using the Supabase **prod** project.
- **Testing:**
  - Vitest unit tests for the money math: totals, discount, tax, rounding.
  - Playwright end-to-end tests for the main flow: sign in → create client → create invoice → download PDF.
- **CI:** GitHub Actions runs lint, type checks and tests on every pull request.
- **Observability:** Vercel's built-in logs only.
- **Budget:** free tiers only (Vercel Hobby, Supabase Free).
- **Deadline:** none.

---

## 8. Assumptions

These were defaults accepted during the interview.

1. Personal/portfolio project that might become paid later.
2. Sign-in is Google OAuth + email magic link through Supabase Auth. No passwords.
3. Onboarding requires only name/business name and email.
4. Delivery is by PDF download only. Share links come in v2.
5. Statuses are set by hand. Overdue is calculated, so there are no background jobs.
6. One optional tax % per invoice, applied after the discount, tax-exclusive.
7. Invoice numbers auto-increment per user with an editable prefix (`INV-0001`) and are never reused.
8. Line items have a description, quantity and unit price. There's one optional invoice-level discount (% or $).
9. Sent invoices are locked. To change one, revert it to Draft or duplicate it.
10. Deleting a client archives them. Invoices keep a snapshot of the client's details.
11. PDFs are generated by `@react-pdf/renderer` on the server.
12. Light mode only.
13. The dashboard shows summary totals plus recent invoices.
14. The only public pages are the landing page and the login page.
15. There are separate Supabase projects for dev and prod.
16. Tests are Vitest for the money math and Playwright for the main flow, with checks in GitHub Actions.
17. Free tiers only.
18. Logo uploads: PNG/JPG, 2 MB max, private bucket.

---

## 9. Open risks

- **Vercel Hobby is for non-commercial use only.** If the app becomes paid, it has to move to Vercel Pro.
- **Supabase Free pauses projects after about a week of inactivity.**
- **Magic-link email limits:** Supabase's built-in email sender has very low hourly limits. Real use needs custom SMTP (for example Resend). Google sign-in isn't affected.
- **Google OAuth setup** requires a one-time Google Cloud project and consent-screen configuration.
- **Timezone for Overdue:** calculate it against the user's local date, not the server's UTC date.
- **PDF rendering:** fonts must be registered. SVG logos are unsupported, so uploads are PNG/JPG only.
- **Next.js 16 changes:** route protection and session refresh go in `proxy.ts`. Older tutorials that use `middleware.ts` or Auth Helpers are out of date.

---

## 10. Verified versions (checked 2026-12-31)

| Package | Version | Notes |
|---|---|---|
| `next` | 16.x (16.5 is the latest found) | Active LTS line. Use `next@latest`. |
| `@supabase/ssr` | ≥ 0.10.0 | Required by the current official Next.js guide |
| `@react-pdf/renderer` | 4.x (4.3.0 is the latest found) | Supports React 19. Use from a route handler. |
| `shadcn` CLI | v4 (`npx shadcn@latest init`) | Tailwind v4 + React 19 |
| `tailwindcss` | v4 | |

Confirm the exact versions with `npm view <pkg> version` when scaffolding.
