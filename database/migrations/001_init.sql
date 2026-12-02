-- StreamSphere schema, version 1. All timestamps are timestamptz (UTC).

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash text NOT NULL,
  display_name  text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 80),
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE roles (name text PRIMARY KEY);
CREATE TABLE permissions (name text PRIMARY KEY);
CREATE TABLE role_permissions (
  role       text NOT NULL REFERENCES roles(name) ON DELETE CASCADE,
  permission text NOT NULL REFERENCES permissions(name) ON DELETE CASCADE,
  PRIMARY KEY (role, permission)
);
CREATE TABLE user_roles (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role    text NOT NULL REFERENCES roles(name),
  PRIMARY KEY (user_id, role)
);

CREATE TABLE devices (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         text NOT NULL,
  platform     text NOT NULL CHECK (platform IN ('web','mobile','tv','other')),
  key_hash     text NOT NULL UNIQUE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  revoked_at   timestamptz
);
CREATE INDEX devices_user_live ON devices(user_id) WHERE revoked_at IS NULL;

CREATE TABLE refresh_tokens (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id  uuid NOT NULL,
  device_id  uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  rotated_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refresh_family ON refresh_tokens(family_id);

CREATE TABLE plans (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code        text NOT NULL UNIQUE,
  name        text NOT NULL,
  tier        int  NOT NULL CHECK (tier BETWEEN 1 AND 10),
  price_minor int  NOT NULL CHECK (price_minor >= 0),
  currency    char(3) NOT NULL,
  period_days int  NOT NULL CHECK (period_days > 0),
  active      boolean NOT NULL DEFAULT true
);
-- One policy per plan; the row with plan_id NULL applies to users without a plan.
CREATE TABLE device_policies (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id                 uuid UNIQUE REFERENCES plans(id) ON DELETE CASCADE,
  max_devices             int NOT NULL CHECK (max_devices BETWEEN 1 AND 50),
  max_streams             int NOT NULL CHECK (max_streams BETWEEN 1 AND 20),
  session_timeout_seconds int NOT NULL CHECK (session_timeout_seconds BETWEEN 15 AND 3600),
  heartbeat_seconds       int NOT NULL CHECK (heartbeat_seconds BETWEEN 2 AND 600),
  CHECK (heartbeat_seconds < session_timeout_seconds)
);
CREATE UNIQUE INDEX device_policy_default ON device_policies((plan_id IS NULL)) WHERE plan_id IS NULL;

CREATE TABLE categories (
  id   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]+$'),
  name text NOT NULL
);
CREATE TABLE genres (
  id   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]+$'),
  name text NOT NULL
);

CREATE TABLE titles (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug             text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]+$'),
  kind             text NOT NULL CHECK (kind IN ('movie','series','episode')),
  parent_id        uuid REFERENCES titles(id) ON DELETE CASCADE,
  season_number    int CHECK (season_number > 0),
  episode_number   int CHECK (episode_number > 0),
  status           text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','unpublished')),
  min_tier         int NOT NULL DEFAULT 1 CHECK (min_tier BETWEEN 0 AND 10),
  current_version  int NOT NULL DEFAULT 1,
  published_at     timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'episode') = (parent_id IS NOT NULL AND season_number IS NOT NULL AND episode_number IS NOT NULL)),
  UNIQUE (parent_id, season_number, episode_number)
);
CREATE INDEX titles_published ON titles(published_at DESC) WHERE status = 'published';

CREATE TABLE metadata_versions (
  title_id       uuid NOT NULL REFERENCES titles(id) ON DELETE CASCADE,
  version        int  NOT NULL CHECK (version > 0),
  name           text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  synopsis       text NOT NULL DEFAULT '',
  release_year   int CHECK (release_year BETWEEN 1888 AND 2200),
  content_rating text NOT NULL DEFAULT 'U' CHECK (content_rating IN ('U','U/A 7+','U/A 13+','U/A 16+','A')),
  language       text NOT NULL DEFAULT 'en',
  editorial_pick boolean NOT NULL DEFAULT false,
  created_by     uuid REFERENCES users(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (title_id, version)
);
CREATE TABLE title_categories (
  title_id    uuid NOT NULL REFERENCES titles(id) ON DELETE CASCADE,
  category_id uuid NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  PRIMARY KEY (title_id, category_id)
);
CREATE INDEX title_categories_by_category ON title_categories(category_id);
CREATE TABLE title_genres (
  title_id uuid NOT NULL REFERENCES titles(id) ON DELETE CASCADE,
  genre_id uuid NOT NULL REFERENCES genres(id) ON DELETE CASCADE,
  PRIMARY KEY (title_id, genre_id)
);
CREATE TABLE availability_windows (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title_id  uuid NOT NULL REFERENCES titles(id) ON DELETE CASCADE,
  starts_at timestamptz NOT NULL,
  ends_at   timestamptz,
  CHECK (ends_at IS NULL OR ends_at > starts_at)
);
CREATE INDEX availability_title ON availability_windows(title_id, starts_at);

CREATE TABLE media_assets (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title_id        uuid NOT NULL REFERENCES titles(id) ON DELETE CASCADE,
  status          text NOT NULL DEFAULT 'uploading'
                  CHECK (status IN ('uploading','uploaded','processing','ready','failed')),
  profile_version int NOT NULL DEFAULT 1 CHECK (profile_version > 0),
  is_active       boolean NOT NULL DEFAULT false,
  duration_ms     int CHECK (duration_ms > 0),
  width           int,
  height          int,
  video_codec     text,
  audio_codec     text,
  output_prefix   text,
  transcoder      text,
  failure_reason  text,
  created_by      uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT is_active OR status = 'ready')
);
CREATE UNIQUE INDEX one_active_asset ON media_assets(title_id) WHERE is_active;

CREATE TABLE source_uploads (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id     uuid NOT NULL UNIQUE REFERENCES media_assets(id) ON DELETE CASCADE,
  filename     text NOT NULL,
  size_bytes   bigint NOT NULL CHECK (size_bytes > 0),
  sha256       char(64) NOT NULL,
  chunk_size   int NOT NULL CHECK (chunk_size > 0),
  total_chunks int NOT NULL CHECK (total_chunks BETWEEN 1 AND 2000),
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','completed','failed')),
  storage_key  text NOT NULL UNIQUE,
  expires_at   timestamptz NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE upload_chunks (
  upload_id  uuid NOT NULL REFERENCES source_uploads(id) ON DELETE CASCADE,
  idx        int  NOT NULL CHECK (idx >= 0),
  size_bytes int  NOT NULL,
  sha256     char(64) NOT NULL,
  PRIMARY KEY (upload_id, idx)
);

CREATE TABLE renditions (
  asset_id        uuid NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
  profile_version int  NOT NULL,
  name            text NOT NULL,
  width           int  NOT NULL,
  height          int  NOT NULL,
  bitrate_kbps    int  NOT NULL,
  playlist_key    text NOT NULL,
  segment_count   int  NOT NULL CHECK (segment_count > 0),
  PRIMARY KEY (asset_id, profile_version, name)
);
CREATE TABLE thumbnails (
  asset_id        uuid NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
  profile_version int  NOT NULL,
  idx             int  NOT NULL,
  storage_key     text NOT NULL,
  PRIMARY KEY (asset_id, profile_version, idx)
);

CREATE TABLE processing_jobs (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id         uuid NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
  profile_version  int  NOT NULL,
  status           text NOT NULL DEFAULT 'queued'
                   CHECK (status IN ('queued','running','succeeded','failed','dead','cancelled')),
  attempts         int  NOT NULL DEFAULT 0,
  max_attempts     int  NOT NULL DEFAULT 4 CHECK (max_attempts > 0),
  run_after        timestamptz NOT NULL DEFAULT now(),
  lease_token      uuid,
  lease_owner      text,
  lease_expires_at timestamptz,
  last_error       text,
  completed_lease  uuid,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'running') = (lease_token IS NOT NULL))
);
-- At most one job per asset and profile version: duplicate enqueue is impossible.
CREATE UNIQUE INDEX one_job_per_profile ON processing_jobs(asset_id, profile_version);
CREATE INDEX jobs_claimable ON processing_jobs(run_after) WHERE status IN ('queued','running');

CREATE TABLE job_attempts (
  job_id      uuid NOT NULL REFERENCES processing_jobs(id) ON DELETE CASCADE,
  attempt     int  NOT NULL,
  worker      text NOT NULL,
  started_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  outcome     text CHECK (outcome IN ('succeeded','failed','lease_expired','cancelled')),
  error       text,
  log         text,
  PRIMARY KEY (job_id, attempt)
);

CREATE TABLE subscriptions (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_id              uuid NOT NULL REFERENCES plans(id),
  status               text NOT NULL CHECK (status IN ('pending','active','grace','cancelled','expired','refunded','failed')),
  current_period_end   timestamptz,
  grace_until          timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  provider_ref         text NOT NULL UNIQUE,
  last_provider_seq    bigint NOT NULL DEFAULT 0,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX one_live_subscription ON subscriptions(user_id) WHERE status IN ('pending','active','grace');
CREATE INDEX subscriptions_due ON subscriptions(current_period_end) WHERE status IN ('active','grace');

CREATE TABLE subscription_events (
  id              bigserial PRIMARY KEY,
  subscription_id uuid NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
  type            text NOT NULL,
  from_status     text,
  to_status       text NOT NULL,
  actor           text NOT NULL,
  detail          jsonb NOT NULL DEFAULT '{}',
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX subscription_events_sub ON subscription_events(subscription_id, id);

-- Materialised per subscription in the same transaction as the state change; time bounds are re-checked on read.
CREATE TABLE entitlements (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subscription_id uuid NOT NULL UNIQUE REFERENCES subscriptions(id) ON DELETE CASCADE,
  tier            int  NOT NULL,
  valid_from      timestamptz NOT NULL,
  valid_until     timestamptz NOT NULL,
  revoked_at      timestamptz,
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX entitlements_user ON entitlements(user_id) WHERE revoked_at IS NULL;

CREATE TABLE payments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subscription_id uuid NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
  amount_minor    int  NOT NULL CHECK (amount_minor >= 0),
  currency        char(3) NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('initial','renewal')),
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','succeeded','failed','refunded')),
  provider_ref    text NOT NULL UNIQUE,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE payment_webhook_events (
  event_id     text PRIMARY KEY,
  type         text NOT NULL,
  provider_ref text NOT NULL,
  seq          bigint NOT NULL,
  outcome      text NOT NULL CHECK (outcome IN ('applied','ignored_stale','ignored_invalid')),
  received_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE playback_sessions (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id         uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  title_id          uuid NOT NULL REFERENCES titles(id) ON DELETE CASCADE,
  asset_id          uuid NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
  status            text NOT NULL DEFAULT 'authorized'
                    CHECK (status IN ('authorized','active','ended','expired','revoked')),
  started_at        timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_heartbeat_at timestamptz NOT NULL DEFAULT now(),
  expires_at        timestamptz NOT NULL,
  ended_at          timestamptz,
  end_reason        text,
  CHECK ((status IN ('authorized','active')) = (ended_at IS NULL))
);
CREATE INDEX sessions_live ON playback_sessions(user_id) WHERE status IN ('authorized','active');

CREATE TABLE watch_progress (
  user_id            uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title_id           uuid NOT NULL REFERENCES titles(id) ON DELETE CASCADE,
  position_ms        int  NOT NULL CHECK (position_ms >= 0),
  duration_ms        int  NOT NULL CHECK (duration_ms > 0),
  completed          boolean NOT NULL DEFAULT false,
  session_started_at timestamptz NOT NULL,
  seq                int  NOT NULL,
  device_id          uuid REFERENCES devices(id) ON DELETE SET NULL,
  updated_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, title_id),
  CHECK (position_ms <= duration_ms)
);
CREATE INDEX progress_recent ON watch_progress(user_id, updated_at DESC);

CREATE TABLE watch_history (
  id          bigserial PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title_id    uuid NOT NULL REFERENCES titles(id) ON DELETE CASCADE,
  session_id  uuid UNIQUE REFERENCES playback_sessions(id) ON DELETE SET NULL,
  watched_ms  int NOT NULL DEFAULT 0 CHECK (watched_ms >= 0),
  completed   boolean NOT NULL DEFAULT false,
  platform    text NOT NULL DEFAULT 'web',
  started_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX history_user ON watch_history(user_id, updated_at DESC);
CREATE INDEX history_title ON watch_history(title_id);

CREATE TABLE playlists (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, name)
);
CREATE TABLE playlist_items (
  playlist_id uuid NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  title_id    uuid NOT NULL REFERENCES titles(id) ON DELETE CASCADE,
  position    int  NOT NULL,
  added_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (playlist_id, title_id)
);

CREATE TABLE notifications (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       text NOT NULL,
  title      text NOT NULL,
  body       text NOT NULL,
  dedupe_key text NOT NULL UNIQUE,
  read_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user ON notifications(user_id, created_at DESC);
CREATE TABLE email_outbox (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  to_address      text NOT NULL,
  subject         text NOT NULL,
  body            text NOT NULL,
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','dead')),
  attempts        int  NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error      text,
  dedupe_key      text NOT NULL UNIQUE,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_logs (
  id          bigserial PRIMARY KEY,
  actor_id    uuid,
  actor_roles text[] NOT NULL DEFAULT '{}',
  action      text NOT NULL,
  entity_type text NOT NULL,
  entity_id   text NOT NULL,
  reason      text,
  detail      jsonb NOT NULL DEFAULT '{}',
  request_id  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_entity ON audit_logs(entity_type, entity_id, id DESC);

CREATE TABLE idempotency_keys (
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  route        text NOT NULL,
  key          text NOT NULL,
  request_hash char(64) NOT NULL,
  status_code  int,
  response     jsonb,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, route, key)
);

-- Append-only history: rows can be inserted, never rewritten.
CREATE FUNCTION forbid_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END $$;
CREATE TRIGGER audit_append_only BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION forbid_update();
CREATE TRIGGER subscription_events_append_only BEFORE UPDATE ON subscription_events
  FOR EACH ROW EXECUTE FUNCTION forbid_update();

-- Publication guard: a title cannot be published without a ready active asset (series excepted) and a window.
CREATE FUNCTION guard_publish() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'published' AND OLD.status <> 'published' THEN
    IF NEW.kind <> 'series' AND NOT EXISTS (
      SELECT 1 FROM media_assets a JOIN renditions r ON r.asset_id = a.id AND r.profile_version = a.profile_version
      WHERE a.title_id = NEW.id AND a.is_active AND a.status = 'ready') THEN
      RAISE EXCEPTION 'title has no ready renditions' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM availability_windows w WHERE w.title_id = NEW.id) THEN
      RAISE EXCEPTION 'title has no availability window' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER titles_publish_guard BEFORE UPDATE OF status ON titles
  FOR EACH ROW EXECUTE FUNCTION guard_publish();

INSERT INTO roles(name) VALUES ('viewer'),('content_editor'),('media_ops'),('support'),('admin');
INSERT INTO permissions(name) VALUES
  ('self:manage'),('catalog:write'),('media:operate'),('support:act'),('subscriptions:read_any'),
  ('analytics:read'),('admin:manage'),('audit:read');
INSERT INTO role_permissions(role, permission) VALUES
  ('viewer','self:manage'),
  ('content_editor','self:manage'),('content_editor','catalog:write'),('content_editor','analytics:read'),
  ('media_ops','self:manage'),('media_ops','media:operate'),
  ('support','self:manage'),('support','support:act'),('support','subscriptions:read_any'),
  ('admin','self:manage'),('admin','catalog:write'),('admin','media:operate'),('admin','support:act'),
  ('admin','subscriptions:read_any'),('admin','analytics:read'),('admin','admin:manage'),('admin','audit:read');
