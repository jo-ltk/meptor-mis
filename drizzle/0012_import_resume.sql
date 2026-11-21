ALTER TABLE import_batches ADD COLUMN IF NOT EXISTS apply_updates boolean NOT NULL DEFAULT true;
