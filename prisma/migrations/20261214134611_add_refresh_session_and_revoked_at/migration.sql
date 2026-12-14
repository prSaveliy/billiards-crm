-- 1. Create refresh_session table
CREATE TABLE "refresh_session" (
    "session_id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ(6),

    CONSTRAINT "refresh_session_pkey" PRIMARY KEY ("session_id"),
    CONSTRAINT "chk_refresh_session_revoked_after_created"
        CHECK ("revoked_at" IS NULL OR "revoked_at" >= "created_at")
);

CREATE INDEX "idx_refresh_session_user_id" ON "refresh_session"("user_id");

ALTER TABLE "refresh_session"
    ADD CONSTRAINT "refresh_session_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("user_id")
    ON DELETE CASCADE ON UPDATE NO ACTION;

-- 2. Add nullable session_id and revoked_at to refresh_token
ALTER TABLE "refresh_token"
    ADD COLUMN "session_id" UUID,
    ADD COLUMN "revoked_at" TIMESTAMPTZ(6);

-- 3. Backfill: promote each existing refresh_token into its own refresh_session
INSERT INTO "refresh_session" ("session_id", "user_id", "created_at")
SELECT "token_id", "user_id", "created_at"
FROM "refresh_token";

UPDATE "refresh_token"
SET "session_id" = "token_id"
WHERE "session_id" IS NULL;

-- 4. Enforce NOT NULL, FK, index, and CHECK on refresh_token; drop old user_id
ALTER TABLE "refresh_token"
    ALTER COLUMN "session_id" SET NOT NULL;

ALTER TABLE "refresh_token"
    DROP CONSTRAINT "refresh_token_user_id_fkey";

DROP INDEX "idx_refresh_token_user_id";

ALTER TABLE "refresh_token"
    DROP COLUMN "user_id";

CREATE INDEX "idx_refresh_token_session_id" ON "refresh_token"("session_id");

ALTER TABLE "refresh_token"
    ADD CONSTRAINT "refresh_token_session_id_fkey"
    FOREIGN KEY ("session_id") REFERENCES "refresh_session"("session_id")
    ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "refresh_token"
    ADD CONSTRAINT "chk_refresh_token_revoked_after_created"
    CHECK ("revoked_at" IS NULL OR "revoked_at" >= "created_at");
