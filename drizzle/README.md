# drizzle

Drizzle migrations and snapshots land here (`npx drizzle-kit generate`).
Schema files live in `src/adapters/persistence/` (adapters own the database).

Table conventions (locked):
- table names `snake_case` **plural**; TS field names `camelCase`
- primary keys: UUID v7 stored as `text`
- timestamps: `timestamptz`, UTC; ISO 8601 at API edges
- every table carries `user_id` from day one (Story 1.2: the better-auth
  tables already do — `sessions.user_id`, `accounts.user_id`; every future
  domain table must carry the same column)

Exception (Story 2.2): `providers` and `provider_models` deliberately carry NO
`user_id` — the synced model catalog is provider-global: the daily sync is a
system job (the worker resolves which key to use, but the resulting catalog is
shared), and every operator reads the same active rows. Adding per-operator
catalog scoping later would be a schema-compatible extension of these two
tables.
