CREATE TABLE IF NOT EXISTS collab_voice_slots (
  project_id uuid NOT NULL REFERENCES collab_projects(id) ON DELETE CASCADE,
  slot_key text NOT NULL CHECK (length(slot_key) BETWEEN 1 AND 180),
  slot jsonb NOT NULL,
  PRIMARY KEY (project_id, slot_key)
);

CREATE TABLE IF NOT EXISTS collab_voice_operations (
  project_id uuid NOT NULL,
  slot_key text NOT NULL,
  operation_id uuid NOT NULL,
  user_id uuid NOT NULL,
  request_hash text NOT NULL,
  PRIMARY KEY (project_id, slot_key, operation_id),
  FOREIGN KEY (project_id, slot_key) REFERENCES collab_voice_slots(project_id, slot_key) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS collab_voice_upload_grants (
  project_id uuid NOT NULL REFERENCES collab_projects(id) ON DELETE CASCADE,
  slot_key text NOT NULL,
  candidate_id uuid NOT NULL,
  user_id uuid NOT NULL,
  object_key text NOT NULL UNIQUE,
  filename text NOT NULL,
  mime text NOT NULL,
  expires_at bigint NOT NULL,
  PRIMARY KEY (project_id, slot_key, candidate_id)
);
