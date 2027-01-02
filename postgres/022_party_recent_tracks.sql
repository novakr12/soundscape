ALTER TABLE party_members ADD COLUMN IF NOT EXISTS recent_tracks text[] NOT NULL DEFAULT '{}';
