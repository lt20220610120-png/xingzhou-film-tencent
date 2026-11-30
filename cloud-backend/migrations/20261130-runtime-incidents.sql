CREATE TABLE IF NOT EXISTS runtime_incidents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  occurred_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  surface text NOT NULL CHECK (surface IN ('main','renderer','cloud')),
  operation text NOT NULL CHECK (operation IN ('uncaught','unhandled-rejection','renderer-exit','render-error','libtv-preparation','libtv-submit','local-share','save-conflict','cloud-write','cloud-read')),
  version text NOT NULL CHECK (version ~ '^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,4}$'),
  mode text NOT NULL CHECK (mode IN ('local','cloud','unknown')),
  status integer NOT NULL CHECK (status IN (0,400,401,403,409,423,429,500,502,503,504))
);
CREATE INDEX IF NOT EXISTS runtime_incidents_time_idx ON runtime_incidents (occurred_at);
CREATE INDEX IF NOT EXISTS runtime_incidents_group_time_idx ON runtime_incidents (surface,operation,occurred_at);
CREATE TABLE IF NOT EXISTS runtime_alert_cooldown (
  surface text NOT NULL,
  operation text NOT NULL,
  claimed_at timestamptz NOT NULL,
  PRIMARY KEY (surface,operation)
);
