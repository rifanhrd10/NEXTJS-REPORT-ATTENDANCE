-- Manual Cuti already blocked sign-in. Do not restore access during migration.
UPDATE employees SET status = 'Nonaktif', updated_at = CURRENT_TIMESTAMP WHERE status = 'Cuti';