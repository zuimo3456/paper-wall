import type pg from "pg";

// Called only by the local Beta entry point, after Better Auth has migrated its tables.
// Account creation and admission commit together. No application-side check can
// allocate the last slot twice, even across simultaneous requests or restarts.
export async function installBetaCapacity(pool:pg.Pool,privateCloud=false){
  const {rows:[db]}=await pool.query("SELECT current_database() AS name,current_user AS identity,host(inet_server_addr()) AS host");
  const valid=privateCloud?db.name==="paper_wall_beta"&&db.identity==="paper-wall-beta"&&db.host===null:/^paper_beta_020(_test_[a-f0-9]+)?$/.test(db.name)&&db.host==="127.0.0.1";
  if(!valid)throw Error("Dedicated local Beta or isolated private peer database required");
  const tx=await pool.connect();let committed=false;
  try{
  await tx.query("BEGIN");
  await tx.query("SELECT pg_advisory_xact_lock(200,50)");
  await tx.query(`
    CREATE TABLE IF NOT EXISTS beta_control (
      singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
      owner_id text REFERENCES "user"(id) ON DELETE SET NULL,
      paused boolean NOT NULL DEFAULT false,
      revision integer NOT NULL DEFAULT 0
    );
    INSERT INTO beta_control DEFAULT VALUES ON CONFLICT DO NOTHING;
    CREATE TABLE IF NOT EXISTS beta_staff (
      user_id text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
      granted_by text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
      registration boolean NOT NULL, sessions boolean NOT NULL,
      CHECK(user_id<>granted_by)
    );
    CREATE TABLE IF NOT EXISTS beta_events (
      seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      actor text REFERENCES "user"(id) ON DELETE SET NULL,
      subject text REFERENCES "user"(id) ON DELETE SET NULL,
      action text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS beta_feedback (
      user_id text REFERENCES "user"(id) ON DELETE CASCADE,
      id uuid NOT NULL,
      category text NOT NULL CHECK(category IN ('使用建议','操作异常','同步问题')),
      body text NOT NULL CHECK(char_length(body) BETWEEN 1 AND 1200),
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY(user_id,id)
    );
    CREATE TABLE IF NOT EXISTS beta_imported_feedback (
      id uuid PRIMARY KEY,
      name text NOT NULL CHECK(char_length(name) BETWEEN 1 AND 120),
      email text NOT NULL CHECK(char_length(email) BETWEEN 1 AND 254),
      category text NOT NULL CHECK(category IN ('使用建议','操作异常','同步问题')),
      body text NOT NULL CHECK(char_length(body) BETWEEN 1 AND 1200),
      reported_at timestamptz NOT NULL,
      imported_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS beta_imported_feedback_created ON beta_imported_feedback(imported_at DESC,id);
    CREATE INDEX IF NOT EXISTS beta_feedback_created ON beta_feedback(created_at DESC,user_id,id);
    CREATE INDEX IF NOT EXISTS beta_feedback_rate ON beta_feedback(user_id,created_at DESC);
    CREATE TABLE IF NOT EXISTS beta_seats (
      seat smallint PRIMARY KEY CHECK (seat BETWEEN 1 AND 50),
      user_id text UNIQUE REFERENCES "user"(id) ON DELETE SET NULL,
      reserved_until timestamptz
    );
    INSERT INTO beta_seats(seat) SELECT generate_series(1,50) ON CONFLICT DO NOTHING;

    CREATE OR REPLACE FUNCTION claim_beta_seat() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      -- Lock only during assignment, never during password hashing or mail delivery.
      PERFORM pg_advisory_xact_lock(200,50);
      IF TG_OP='INSERT' AND EXISTS (SELECT 1 FROM beta_control WHERE paused AND owner_id IS NOT NULL)
        THEN RAISE EXCEPTION 'BETA_PAUSED'; END IF;
      UPDATE beta_seats
        SET user_id=NEW.id,
            reserved_until=NULL
        WHERE seat=(
          SELECT seat FROM beta_seats
          WHERE user_id=NEW.id OR user_id IS NULL
          ORDER BY (user_id IS NOT DISTINCT FROM NEW.id) DESC,seat
          LIMIT 1 FOR UPDATE
        );
      IF NOT FOUND THEN RAISE EXCEPTION 'BETA_FULL'; END IF;
      RETURN NEW;
    END $$;
    CREATE OR REPLACE TRIGGER beta_admission
      AFTER INSERT ON "user"
      FOR EACH ROW EXECUTE FUNCTION claim_beta_seat();
  `);
  const {rows:[count]}=await tx.query('SELECT count(*)::int AS n FROM "user"');
  if(count.n>50)throw Error("Existing Beta users exceed the 50-account limit; review manually without deleting accounts.");
  await tx.query(`UPDATE beta_seats SET reserved_until=NULL WHERE reserved_until IS NOT NULL;
    WITH missing AS (SELECT u.id,row_number() OVER (ORDER BY u."createdAt",u.id) rn FROM "user" u WHERE NOT EXISTS (SELECT 1 FROM beta_seats s WHERE s.user_id=u.id)),
    free AS (SELECT seat,row_number() OVER (ORDER BY seat) rn FROM beta_seats WHERE user_id IS NULL)
    UPDATE beta_seats s SET user_id=missing.id FROM missing JOIN free USING(rn) WHERE s.seat=free.seat`);
  const missing=await tx.query(`SELECT 1 FROM "user" u WHERE NOT EXISTS (SELECT 1 FROM beta_seats s WHERE s.user_id=u.id) LIMIT 1`);
  if(missing.rowCount)throw Error("Beta seats need reconciliation");
  await tx.query("COMMIT");committed=true;
  }finally{try{if(!committed)await tx.query("ROLLBACK");}finally{tx.release();}}
}

export async function betaCapacity(pool:pg.Pool){
  const {rows:[row]}=await pool.query(`SELECT count(*)::integer AS used,
    (SELECT paused AND owner_id IS NOT NULL FROM beta_control) AS paused FROM beta_seats
    WHERE user_id IS NOT NULL`);
  return {limit:50,remaining:50-row.used,paused:row.paused as boolean};
}
