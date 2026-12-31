// Database security tests: applies all migrations to an in-memory Postgres (PGlite)
// with stand-ins for Supabase auth/storage, then checks RLS, locking and numbering.
// Run: npm run test:db
import { PGlite } from "@electric-sql/pglite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL("../migrations/", import.meta.url));
const migration = readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((f) => readFileSync(join(dir, f), "utf8"))
  .join("\n");
const db = new PGlite();

// --- Supabase stand-ins -----------------------------------------------------
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb);
  create function auth.uid() returns uuid language sql stable
    as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated, service_role;
  grant execute on function auth.uid() to public;
  create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean,
    file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
  alter table storage.objects enable row level security;
  create function storage.foldername(name text) returns text[] language sql immutable
    as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  grant usage on schema storage to authenticated;
  grant all on storage.objects to authenticated;
`);

await db.exec(migration);
console.log("migration applied OK");

const A = "00000000-0000-0000-0000-00000000000a";
const B = "00000000-0000-0000-0000-00000000000b";
await db.exec(`insert into auth.users values
  ('${A}', 'a@example.com', '{"full_name":"Alice"}'),
  ('${B}', 'b@example.com', '{}')`);

let pass = 0,
  fail = 0;
const check = (name, cond, extra = "") => {
  if (cond) {
    pass++;
    console.log("  ✓", name);
  } else {
    fail++;
    console.log("  ✗", name, extra);
  }
};
async function as(uid, fn) {
  await db.exec(
    uid
      ? `set role authenticated; set request.jwt.claim.sub = '${uid}';`
      : `set role anon; set request.jwt.claim.sub = '';`,
  );
  try {
    return await fn();
  } finally {
    await db.exec("reset role; reset request.jwt.claim.sub;");
  }
}
async function expectError(name, sqlText, params, pattern) {
  try {
    await db.query(sqlText, params);
    check(name, false, "(no error)");
  } catch (e) {
    check(
      name,
      pattern ? pattern.test(e.message) : true,
      `(got: ${e.message})`,
    );
  }
}
const items = (arr) => JSON.stringify(arr);
const createSql = `select public.create_invoice($1,'2026-12-01','2026-12-31','none',0,0,$2,0,0,$2,null,$3::jsonb,$4) as id`;

// --- profiles ---------------------------------------------------------------
const profs = await db.query(
  "select id, full_name, invoice_prefix from public.profiles order by id",
);
check(
  "profile auto-created for each user",
  profs.rows.length === 2 && profs.rows[0].full_name === "Alice",
);

// --- user A: client + invoices ----------------------------------------------
let clientA, inv1, inv2;
await as(A, async () => {
  clientA = (
    await db.query(
      "insert into public.clients (name) values ('Acme') returning id",
    )
  ).rows[0].id;
  check("A can create a client (user_id defaults to auth.uid())", !!clientA);

  const key = "11111111-1111-1111-1111-111111111111";
  const its = items([
    {
      description: "Design",
      quantity: "2.5",
      unit_price_cents: 10000,
      line_total_cents: 25000,
    },
  ]);
  inv1 = (await db.query(createSql, [clientA, 25000, its, key])).rows[0].id;
  const again = (await db.query(createSql, [clientA, 25000, its, key])).rows[0]
    .id;
  check("create_invoice is idempotent for the same key", again === inv1);
  inv2 = (await db.query(createSql, [clientA, 25000, its, null])).rows[0].id;
  const nums = (
    await db.query("select number from public.invoices order by number")
  ).rows.map((r) => r.number);
  check(
    "numbers are sequential, no gap from idempotent retry",
    JSON.stringify(nums) === '["INV-0001","INV-0002"]',
    JSON.stringify(nums),
  );
  const snap = (
    await db.query(
      "select client_snapshot->>'name' n from public.invoices where id=$1",
      [inv1],
    )
  ).rows[0].n;
  check("client snapshot stored", snap === "Acme");

  await expectError(
    "subtotal must equal sum of lines",
    createSql,
    [clientA, 99, its, null],
    /Subtotal/,
  );
  await expectError(
    "line total must equal qty × price",
    createSql,
    [
      clientA,
      1,
      items([
        {
          description: "x",
          quantity: "1",
          unit_price_cents: 100,
          line_total_cents: 1,
        },
      ]),
      null,
    ],
    /check constraint/,
  );
  await expectError(
    "empty invoice rejected",
    createSql,
    [clientA, 0, "[]", null],
    /at least one/,
  );
  await expectError(
    "direct insert into invoices denied",
    "insert into public.invoices (client_id, number, issue_date, due_date, client_snapshot, business_snapshot, subtotal_cents, discount_cents, tax_cents, total_cents) values ($1,'X','2026-01-01','2026-01-01','{}','{}',0,0,0,0)",
    [clientA],
    /permission denied|row-level security/,
  );
  await expectError(
    "cannot bump own next_invoice_number",
    "update public.profiles set next_invoice_number = 1",
    [],
    /permission denied/,
  );
  await expectError(
    "clients cannot be deleted (archive only)",
    "delete from public.clients where id=$1",
    [clientA],
    /permission denied/,
  );

  // update_draft_invoice
  await db.query(
    `select public.update_draft_invoice($1,$2,'2026-12-01','2026-12-31','percent',1000,800,$3,2500,1800,24300,'thanks',$4::jsonb)`,
    [inv1, clientA, 25000, its],
  );
  const u = (
    await db.query(
      "select total_cents, notes from public.invoices where id=$1",
      [inv1],
    )
  ).rows[0];
  check(
    "update_draft_invoice updates a draft",
    Number(u.total_cents) === 24300 && u.notes === "thanks",
  );

  // lifecycle
  await expectError(
    "draft → paid not allowed",
    "update public.invoices set status='paid' where id=$1",
    [inv1],
    /Cannot change status/,
  );
  await db.query("update public.invoices set status='sent' where id=$1", [
    inv1,
  ]);
  const s = (
    await db.query("select status, sent_at from public.invoices where id=$1", [
      inv1,
    ])
  ).rows[0];
  check("draft → sent sets sent_at", s.status === "sent" && s.sent_at !== null);
  await expectError(
    "sent invoice fields are locked",
    "update public.invoices set notes='edited' where id=$1",
    [inv1],
    /locked/,
  );
  await expectError(
    "sent invoice items are locked",
    "insert into public.invoice_items (invoice_id, position, description, quantity, unit_price_cents, line_total_cents) values ($1,1,'x',1,1,1)",
    [inv1],
    /locked/,
  );
  await expectError(
    "update_draft_invoice refuses a sent invoice",
    `select public.update_draft_invoice($1,$2,'2026-12-01','2026-12-31','none',0,0,$3,0,0,$3,null,$4::jsonb)`,
    [inv1, clientA, 25000, its],
    /Draft invoice not found/,
  );
  const del = await db.query("delete from public.invoices where id=$1", [inv1]);
  check("sent invoice cannot be deleted", del.affectedRows === 0);
  await db.query("update public.invoices set status='paid' where id=$1", [
    inv1,
  ]);
  await db.query("update public.invoices set status='sent' where id=$1", [
    inv1,
  ]);
  const p = (
    await db.query("select paid_at from public.invoices where id=$1", [inv1])
  ).rows[0];
  check("paid → sent clears paid_at", p.paid_at === null);
  await db.query("update public.invoices set status='draft' where id=$1", [
    inv1,
  ]);
  const d = (
    await db.query("select sent_at from public.invoices where id=$1", [inv1])
  ).rows[0];
  check("sent → draft clears sent_at", d.sent_at === null);
  const del2 = await db.query("delete from public.invoices where id=$1", [
    inv2,
  ]);
  check(
    "draft invoice can be deleted (items cascade)",
    del2.affectedRows === 1,
  );

  // storage
  await db.query(
    "insert into storage.objects (bucket_id, name) values ('logos', $1)",
    [`${A}/logo.png`],
  );
  check("A can upload to own logo folder", true);
  await expectError(
    "A cannot upload into B's folder",
    "insert into storage.objects (bucket_id, name) values ('logos', $1)",
    [`${B}/logo.png`],
    /row-level security/,
  );
});

// --- user B: isolation ------------------------------------------------------
await as(B, async () => {
  const c = await db.query("select count(*)::int n from public.clients");
  const i = await db.query("select count(*)::int n from public.invoices");
  const it = await db.query("select count(*)::int n from public.invoice_items");
  check(
    "B sees none of A's clients/invoices/items",
    c.rows[0].n === 0 && i.rows[0].n === 0 && it.rows[0].n === 0,
  );
  await expectError(
    "B cannot invoice A's client",
    createSql,
    [
      clientA,
      100,
      items([
        {
          description: "x",
          quantity: "1",
          unit_price_cents: 100,
          line_total_cents: 100,
        },
      ]),
      null,
    ],
    /Client not found/,
  );
  await expectError(
    "B cannot create a client owned by A",
    "insert into public.clients (user_id, name) values ($1, 'x')",
    [A],
    /row-level security/,
  );
  const up = await db.query(
    "update public.invoices set status='sent' where id=$1",
    [inv1],
  );
  check("B cannot update A's invoice", up.affectedRows === 0);
  const own = (
    await db.query(createSql, [
      (
        await db.query(
          "insert into public.clients (name) values ('Beta') returning id",
        )
      ).rows[0].id,
      100,
      items([
        {
          description: "x",
          quantity: "1",
          unit_price_cents: 100,
          line_total_cents: 100,
        },
      ]),
      null,
    ])
  ).rows[0].id;
  const n = (
    await db.query("select number from public.invoices where id=$1", [own])
  ).rows[0].number;
  check("B's numbering is independent (INV-0001)", n === "INV-0001", n);
  const objs = await db.query("select count(*)::int n from storage.objects");
  check("B cannot see A's logo", objs.rows[0].n === 0);
});

// --- anon -------------------------------------------------------------------
await as(null, async () => {
  await expectError(
    "anon cannot read invoices",
    "select * from public.invoices",
    [],
    /permission denied/,
  );
  await expectError(
    "anon cannot call create_invoice",
    createSql,
    [clientA, 100, "[]", null],
    /permission denied/,
  );
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
