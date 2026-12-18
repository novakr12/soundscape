CREATE INDEX IF NOT EXISTS notifications_created ON notifications (created_at);
CREATE INDEX IF NOT EXISTS plays_user_track_time ON plays (user_id, track_id, played_at);
