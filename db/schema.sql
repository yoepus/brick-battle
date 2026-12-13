-- Brick Battle database, schema version 1 (baseline).
-- Idempotent: the API runs this once per cold start (inside one transaction, under an advisory
-- lock), so nobody ever has to run SQL by hand. Later changes go into server-lib/schema.js
-- MIGRATIONS as numbered steps; never edit a table here in a way that breaks an existing database.
-- All times are epoch milliseconds (bigint). Statements are separated by a ";" at the end of a line.

CREATE TABLE IF NOT EXISTS schema_version (
  version     integer PRIMARY KEY,
  applied_at  bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id          text PRIMARY KEY,
  username    text NOT NULL UNIQUE,
  pass_hash   text NOT NULL,              -- 'scrypt$N$r$p$<key base64>'
  pass_salt   text NOT NULL,              -- 16 random bytes, base64
  created_at  bigint NOT NULL,
  last_seen   bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash  text PRIMARY KEY,           -- HMAC-SHA256(SESSION_SECRET, token); the token itself is never stored
  kind        text NOT NULL,              -- 'user' | 'admin'
  user_id     text REFERENCES users(id) ON DELETE CASCADE,
  created_at  bigint NOT NULL,
  expires_at  bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS docs (
  owner       text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        text NOT NULL,              -- 'parts' | 'figures' | 'scenes' | 'settings'
  id          text NOT NULL,
  json        text NOT NULL,
  updated_at  bigint NOT NULL,
  PRIMARY KEY (owner, kind, id)
);

CREATE TABLE IF NOT EXISTS images (
  owner       text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id          text NOT NULL,
  png         bytea NOT NULL,             -- validated, metadata-stripped PNG
  bytes       integer NOT NULL,
  w           integer NOT NULL,
  h           integer NOT NULL,
  created_at  bigint NOT NULL,
  PRIMARY KEY (owner, id)
);

CREATE TABLE IF NOT EXISTS invites (
  code        text PRIMARY KEY,
  created_at  bigint NOT NULL,
  source      text NOT NULL,              -- 'env' | 'admin'
  revoked     boolean NOT NULL DEFAULT false,
  uses        integer NOT NULL DEFAULT 0
);

-- Rate limits (functions are stateless, so counters live here). Keys look like 'api:u:<id>',
-- 'login:ip:<ip>', 'sig:<peer>'. Window limiters use count/prev_count/window_start (sliding window
-- estimate); login limiters also use strikes/lock_until/last_fail. Rows expire at expires_at.
CREATE TABLE IF NOT EXISTS rate (
  key          text PRIMARY KEY,
  count        integer NOT NULL DEFAULT 0,
  prev_count   integer NOT NULL DEFAULT 0,
  window_start bigint NOT NULL,
  strikes      integer NOT NULL DEFAULT 0,
  lock_until   bigint NOT NULL DEFAULT 0,
  last_fail    bigint NOT NULL DEFAULT 0,
  expires_at   bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS rate_expires ON rate(expires_at);

-- Online play: the server only introduces browsers to each other (WebRTC signalling).
CREATE TABLE IF NOT EXISTS rooms (
  code        text PRIMARY KEY,           -- 4 letters from ABCDEFGHJKMNPQRSTUVWXYZ
  host_user   text,                       -- users.id when the host is signed in
  host_name   text NOT NULL,
  host_peer   text NOT NULL,
  mode        text NOT NULL,              -- '1v1' | '2v2' | '1v1v1'
  created_at  bigint NOT NULL,
  last_seen   bigint NOT NULL,
  state       text NOT NULL DEFAULT 'lobby'   -- 'lobby' | 'playing' | 'closed'
);
CREATE INDEX IF NOT EXISTS rooms_seen ON rooms(last_seen);

CREATE TABLE IF NOT EXISTS room_peers (
  code        text NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
  peer_id     text NOT NULL,
  name        text NOT NULL,
  user_id     text,                       -- users.id when signed in, else NULL (guest)
  team        text,
  token_hash  text NOT NULL UNIQUE,       -- SHA-256 of the 256-bit room token
  joined_at   bigint NOT NULL,
  last_seen   bigint NOT NULL,
  PRIMARY KEY (code, peer_id)
);

CREATE TABLE IF NOT EXISTS signals (
  id          bigserial PRIMARY KEY,
  code        text NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
  to_peer     text NOT NULL,
  from_peer   text NOT NULL,
  body        jsonb NOT NULL,
  created_at  bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS signals_inbox ON signals(code, to_peer, id);
CREATE INDEX IF NOT EXISTS signals_created ON signals(created_at);

CREATE TABLE IF NOT EXISTS admin_log (
  id          bigserial PRIMARY KEY,
  at          bigint NOT NULL,
  action      text NOT NULL,
  target      text,
  detail      text
);
