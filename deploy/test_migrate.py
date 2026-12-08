import contextlib
import io
from pathlib import Path
import sqlite3
import tempfile
import unittest

from migrate import migrate


MIGRATIONS = Path(__file__).resolve().parents[1] / "drizzle"


class MigrationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.database = Path(self.temp.name) / "attendance.sqlite"

    def run_migrations(self, directory=MIGRATIONS, adopt=False):
        with contextlib.redirect_stdout(io.StringIO()):
            migrate(self.database, directory, adopt)

    def test_fresh_database_and_repeated_deployment(self):
        self.run_migrations()
        self.run_migrations()
        with sqlite3.connect(self.database) as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM hris_deploy_migrations").fetchone()[0], 21)
            self.assertIn("username", [row[1] for row in db.execute("PRAGMA table_info(admins)")])
            self.assertIsNotNone(db.execute("SELECT name FROM sqlite_master WHERE name='payroll_slips'").fetchone())

    def test_explicit_legacy_adoption_preserves_employees_and_passwords(self):
        with sqlite3.connect(self.database) as db:
            for file in sorted(MIGRATIONS.glob("*.sql"))[:6]:
                db.executescript(file.read_text())
            db.execute("INSERT INTO admins(id,name,email,role) VALUES ('adm-1','Admin','admin@example.test','Super Admin')")
            db.execute("INSERT INTO admin_credentials(admin_id,password_hash) VALUES ('adm-1','existing-password-hash')")
            db.commit()
        with self.assertRaisesRegex(ValueError, "explicit --adopt-legacy"):
            self.run_migrations()
        self.run_migrations(adopt=True)
        with sqlite3.connect(self.database) as db:
            self.assertEqual(db.execute("SELECT username FROM admins WHERE id='adm-1'").fetchone()[0], "superadmin")
            self.assertEqual(db.execute("SELECT password_hash FROM admin_credentials").fetchone()[0], "existing-password-hash")

    def test_mismatched_legacy_schema_is_not_adopted(self):
        with sqlite3.connect(self.database) as db:
            db.execute("CREATE TABLE admins(id TEXT PRIMARY KEY)")
        with self.assertRaisesRegex(ValueError, "Legacy schema mismatch"):
            self.run_migrations(adopt=True)
        with sqlite3.connect(self.database) as db:
            self.assertIsNone(db.execute("SELECT name FROM sqlite_master WHERE name='hris_deploy_migrations'").fetchone())

    def test_failed_migration_rolls_back_data_and_ledger(self):
        directory = Path(self.temp.name) / "migrations"
        directory.mkdir()
        file = directory / "0000_example.sql"
        file.write_text("CREATE TABLE example(value TEXT); INSERT INTO absent VALUES (1);")
        with self.assertRaises(sqlite3.OperationalError):
            self.run_migrations(directory)
        with sqlite3.connect(self.database) as db:
            self.assertIsNone(db.execute("SELECT name FROM sqlite_master WHERE name='example'").fetchone())
            self.assertEqual(db.execute("SELECT COUNT(*) FROM hris_deploy_migrations").fetchone()[0], 0)

    def test_changed_applied_migration_is_rejected(self):
        directory = Path(self.temp.name) / "migrations"
        directory.mkdir()
        file = directory / "0000_example.sql"
        file.write_text("CREATE TABLE example(value TEXT);")
        self.run_migrations(directory)
        file.write_text("CREATE TABLE different(value TEXT);")
        with self.assertRaisesRegex(ValueError, "Applied migration was modified"):
            self.run_migrations(directory)


if __name__ == "__main__":
    unittest.main()
