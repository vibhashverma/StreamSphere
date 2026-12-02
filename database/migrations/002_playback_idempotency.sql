-- Playback authorization is idempotent in the domain (not by caching responses),
-- so a replayed request is re-authorised and no signed token is ever stored.
ALTER TABLE playback_sessions ADD COLUMN request_key text;
CREATE UNIQUE INDEX playback_request_key ON playback_sessions(user_id, request_key) WHERE request_key IS NOT NULL;

-- A device counts against the plan limit from its first playback, so a user at the
-- limit can still sign in and remove an old device.
ALTER TABLE devices ADD COLUMN playback_registered_at timestamptz;
