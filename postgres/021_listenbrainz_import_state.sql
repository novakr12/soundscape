UPDATE import_state s
SET listened_up_to = CASE
  WHEN s.imported_at >= r.created_at THEN 'epoch'::timestamptz
  ELSE least(s.listened_up_to, s.imported_at)
END
FROM relay_settings r
WHERE s.source = 'listenbrainz'
  AND r.user_id = s.user_id
  AND lower(r.listenbrainz_user) = lower(s.external_user);

UPDATE import_state s
SET listened_up_to = 'epoch'
WHERE s.source = 'listenbrainz'
  AND EXISTS (SELECT 1 FROM plays p WHERE p.user_id = s.user_id OFFSET 4999);
