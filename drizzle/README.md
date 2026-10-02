# drizzle

Drizzle migrations and snapshots land here (`npx drizzle-kit generate`).
Schema files live in `src/adapters/persistence/` (adapters own the database).

Table conventions (locked):
- table names `snake_case` **plural**; TS field names `camelCase`
- primary keys: UUID v7 stored as `text`
- timestamps: `timestamptz`, UTC; ISO 8601 at API edges
- every table carries `user_id` from day one (arrives with Story 1.2)
