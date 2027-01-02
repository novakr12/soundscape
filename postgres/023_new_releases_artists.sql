ALTER TABLE new_releases DROP CONSTRAINT IF EXISTS new_releases_pkey;
ALTER TABLE new_releases ADD PRIMARY KEY (mbid, artist_id);
