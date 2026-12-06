# Database backup and restore

Procedure for backing up and restoring the local PostgreSQL database. It must be proven before any
destructive or irreversible migration, including M7a-2 (`20261206100005`, see `DATABASE_SCHEMA.md`).
The application has only run locally. This is not a production runbook.

## Scope and warnings

- **Restoring a backup discards every database write made after that backup was taken**, for
  every table, including device ownership, sessions, reminders and sync data. Plan for it.
- **Backups contain sensitive data**: password hashes, hashed session and reset tokens, email
  addresses and reminder content. Store them only outside the repository and encrypt them at rest.
  Never commit a dump.
- **M7a-2 has no automatic rollback.** Its `down/0` raises deliberately, because the backfill
  permanently clears revoked-device metadata and the tombstone constraint is the safety guarantee.
  Recovery from M7a-2 is a separately reviewed restore from a pre-migration backup, never a
  `down` migration.
- Never restore over a database that is in use. Restore into a new, uniquely named database and
  verify it before any cut-over.

## Required tools and versions

| Item | Version used (verified 2026-12-06) | Notes |
|---|---|---|
| PostgreSQL server | 18.7 (`postgres:18` image, `infrastructure/compose.yaml`) | |
| `pg_dump` / `pg_restore` | 18.7, from inside the `pingit-postgres` container | Use the server's major version. A newer or older client is not supported. |
| Docker | Docker Desktop with the `pingit-postgres` container running | |

The host machine does not have `pg_dump` installed. The procedure runs the client tools inside the
container, so the client version always matches the server.

## Container and database identification

- Container: `pingit-postgres` (from `infrastructure/compose.yaml`, service `postgres`).
- Port: published on loopback only, `127.0.0.1:5432`. Inside the container the server listens on 127.0.0.1.
- Database names (all on the same server): `pingit_dev`, `pingit_test`, `pingit_ownership_mvp_test`,
  `pingit_concurrency_test`, and others. **Always name the database explicitly.** Do not assume
  a default. Do not run a backup or restore against a database whose name has not been checked.
- Credentials come from the container's own environment (`POSTGRES_USER`, `POSTGRES_PASSWORD`).
  The commands below read them inside the container with `sh -c`. They are never printed or
  placed on the command line of the host.

Before any backup, confirm the target exists and is the intended one:

```powershell
docker exec pingit-postgres sh -c 'export PGPASSWORD="$POSTGRES_PASSWORD"; psql -U "$POSTGRES_USER" -h 127.0.0.1 -d postgres -Atc "SELECT datname FROM pg_database ORDER BY 1"'
```

## Backup storage

- Directory: outside the repository and outside the container, for example
  `C:\Users\<you>\Desktop\PingIT-db-backups`. The directory is not tracked by Git.
- Filename: `<database>_<YYYYMMDD-HHMMSS>.dump`, so names are unique and never overwrite each other.
- Format: PostgreSQL custom format (`-Fc`), compressed, restorable with `pg_restore` selectively.

## Backup procedure

PowerShell, from the repository root. `$db` is the database name. Nothing is overwritten, because
the output file name is timestamped and PowerShell refuses to overwrite an existing file (`-NoClobber`).

```powershell
$db  = 'pingit_ownership_mvp_test'        # the database to back up. Check it first.
$dir = 'C:\Users\<you>\Desktop\PingIT-db-backups'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$out = Join-Path $dir ("{0}_{1}.dump" -f $db, (Get-Date -Format 'yyyyMMdd-HHmmss'))

# Stream the archive from the container's pg_dump to a host file.
$cmd = "export PGPASSWORD=`"`$POSTGRES_PASSWORD`"; pg_dump -U `"`$POSTGRES_USER`" -h 127.0.0.1 -d $db -Fc --no-owner --no-acl"
cmd /c "docker exec pingit-postgres sh -c '$cmd' > `"$out`""
```

Bash (Git Bash) equivalent, with the same file-safety guard:

```bash
DB=pingit_ownership_mvp_test
DIR="$HOME/Desktop/PingIT-db-backups"; mkdir -p "$DIR"
OUT="$DIR/${DB}_$(date +%Y%m%d-%H%M%S).dump"
set -C    # noclobber: refuse to overwrite an existing file
docker exec pingit-postgres sh -c "export PGPASSWORD=\"\$POSTGRES_PASSWORD\"; pg_dump -U \"\$POSTGRES_USER\" -h 127.0.0.1 -d $DB -Fc --no-owner --no-acl" > "$OUT"
set +C
```

Flags: `--no-owner` and `--no-acl` make the archive restorable into a database owned by a
different role. The default `pg_dump` output includes sequences, constraints, indexes and
extensions.

## Verification of a backup archive

Do not treat a backup as valid until all of these pass:

1. The file exists and is non-empty.
2. `pg_restore --list` reads the whole archive with exit 0. Save the table of contents as evidence.
3. The table of contents contains the expected objects (tables, indexes, constraints, sequences).

```bash
docker exec -i pingit-postgres pg_restore --list < "$OUT" > "${OUT%.dump}.toc.txt"; echo "exit=$?"
```

The archive is complete only if `pg_restore --list` exits 0. An interrupted or truncated dump
fails here. Stop and repeat the backup if any step fails.

## Restore procedure

Restore into a **new** database. Never restore over an existing database.

1. Choose a unique name, for example `pingit_ownership_mvp_restore_verify`.
2. Check that the name does not already exist. If it does, pick another name. Do not drop anything.
3. Create the database and restore into it:

```bash
TARGET=pingit_ownership_mvp_restore_verify
docker exec pingit-postgres sh -c "export PGPASSWORD=\"\$POSTGRES_PASSWORD\"; psql -U \"\$POSTGRES_USER\" -h 127.0.0.1 -d postgres -v ON_ERROR_STOP=1 -c 'CREATE DATABASE $TARGET'"
docker exec -i pingit-postgres sh -c "export PGPASSWORD=\"\$POSTGRES_PASSWORD\"; pg_restore -U \"\$POSTGRES_USER\" -h 127.0.0.1 -d $TARGET --no-owner --no-acl --exit-on-error" < "$OUT"
```

`--exit-on-error` stops at the first failure instead of leaving a partially restored database
without warning. Treat any non-zero exit as a failed restore.

Do not run application migrations or start the application against a restored database as part of
the restore. A restored database is for inspection and verification first.

## Verification of a restore

Compare the source and the restored database with a read-only catalog query, then diff the outputs.
The comparison is valid only if both queries exit 0 with no errors. A comparison in which either side
fails is not evidence and must not be reported as a match.

Compare at least:

- tables, columns (type, nullability, default)
- indexes (definition)
- constraints (name, type, definition, validation state)
- sequences and extensions
- `schema_migrations` versions
- row counts for application tables

Use `SET default_transaction_read_only = on` in the comparison session, so the check cannot modify
either database.

## Recovery limitations

- A restore returns the database to the moment of the backup. Writes made after that moment, on any
  table, are lost. Quantify and communicate this before restoring.
- A row-count match with an empty source proves the schema, not the data. A backup of a database
  that has data should be checked against data-level expectations as well.
- A restored database that has been verified is not automatically the live database. Switching
  the application to it is a separate, reviewed step.
- Restoring a pre-M7a-2 backup returns the schema to `20261206100004` and the devices to their
  pre-backfill state. Any device revocation made after the backup is lost.

## Before M7a-2

1. Stop every R1 instance (see the readiness audit).
2. Take a backup of the target database, following the backup procedure above.
3. Verify the archive with `pg_restore --list`.
4. Restore it into a new database and run the verification comparison.
5. Record the backup path, size and verification results with the migration run.
6. Apply M7a-2 only under a separately reviewed decision. Its `down/0` refuses, so recovery
   means restoring the verified backup, not reversing the migration.
