#!/usr/bin/env python3
import argparse
import hashlib
from pathlib import Path
import sqlite3


def schema(db, table):
    return sorted((row[1], row[2].upper(), bool(row[3] or row[5]), row[5]) for row in db.execute(f'PRAGMA table_info("{table}")'))


def migrate(database, directory, adopt_legacy=False):
    files = sorted(Path(directory).glob("[0-9][0-9][0-9][0-9]_*.sql"))
    if not files:
        raise ValueError("No SQL migrations found")
    with sqlite3.connect(database) as db:
        db.execute("PRAGMA foreign_keys=ON")
        ledger = db.execute("SELECT 1 FROM sqlite_master WHERE name='hris_deploy_migrations'").fetchone()
        existing = db.execute("SELECT 1 FROM sqlite_master WHERE name='admins'").fetchone()
        if existing and not ledger:
            if not adopt_legacy:
                raise ValueError("Existing untracked database requires explicit --adopt-legacy")
            baseline = [file for file in files if file.name[:4] <= "0005"]
            if len(baseline) != 6:
                raise ValueError("Legacy baseline requires migrations 0000 through 0005")
            with sqlite3.connect(":memory:") as reference:
                for file in baseline:
                    reference.executescript(file.read_text())
                tables = [row[0] for row in reference.execute("SELECT name FROM sqlite_master WHERE type='table'")]
                for table in tables:
                    if schema(db, table) != schema(reference, table):
                        raise ValueError(f"Legacy schema mismatch: {table}")
                    if "id" in {column[0] for column in schema(db, table)}:
                        if db.execute(f'SELECT 1 FROM "{table}" WHERE id IS NULL LIMIT 1').fetchone():
                            raise ValueError(f"Legacy table has null IDs: {table}")
            db.execute("CREATE TABLE hris_deploy_migrations(name TEXT PRIMARY KEY, sha256 TEXT NOT NULL)")
            db.executemany("INSERT INTO hris_deploy_migrations VALUES (?, ?)",
                           [(file.name, hashlib.sha256(file.read_bytes()).hexdigest()) for file in baseline])
            db.commit()
        else:
            db.execute("CREATE TABLE IF NOT EXISTS hris_deploy_migrations(name TEXT PRIMARY KEY, sha256 TEXT NOT NULL)")
            db.commit()
        applied = dict(db.execute("SELECT name,sha256 FROM hris_deploy_migrations"))
        if set(applied) - {file.name for file in files}:
            raise ValueError("Release is missing previously applied migrations")
        for file in files:
            checksum = hashlib.sha256(file.read_bytes()).hexdigest()
            if file.name in applied:
                if applied[file.name] != checksum:
                    raise ValueError(f"Applied migration was modified: {file.name}")
                continue
            # executescript commits implicitly; include the migration and ledger in one transaction.
            sql = file.read_text()
            sql += f"\nINSERT INTO hris_deploy_migrations VALUES ('{file.name}', '{checksum}');"
            try:
                db.executescript("BEGIN IMMEDIATE;\n" + sql + "\nCOMMIT;")
            except BaseException:
                db.rollback()
                raise
            print(f"Applied {file.name}")
        if db.execute("PRAGMA foreign_key_check").fetchone():
            raise ValueError("Database has foreign key violations")
        if db.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise ValueError("Database integrity check failed")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("state", type=Path)
    parser.add_argument("migrations", type=Path)
    parser.add_argument("--adopt-legacy", action="store_true")
    args = parser.parse_args()
    databases = []
    for file in (args.state / "v3/d1").rglob("*.sqlite"):
        if file.name == "metadata.sqlite":
            continue
        with sqlite3.connect(f"file:{file}?mode=ro", uri=True) as db:
            if db.execute("SELECT 1 FROM sqlite_master WHERE name='admins'").fetchone():
                databases.append(file)
    if len(databases) != 1:
        raise ValueError(f"Expected one attendance database, found {len(databases)}")
    migrate(databases[0], args.migrations, args.adopt_legacy)


if __name__ == "__main__":
    main()
