# Invoice Generator

Invoicing web app for solo freelancers. Next.js 16 (App Router) · Supabase (Auth + Postgres + Storage) · shadcn/ui · Vercel.

- Product spec: [spec.md](spec.md)
- Implementation plan: [implementation-plan.md](implementation-plan.md)

## Local development

```bash
cp .env.example .env.local   # fill in the Supabase DEV project values
npm install
npm run dev                  # http://localhost:3000
```

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Dev server |
| `npm run build` | Production build |
| `npm run lint` | ESLint |
| `npm run typecheck` | TypeScript check |
| `npm test` | Unit tests (Vitest) |
| `npm run e2e` | End-to-end tests (Playwright) |
