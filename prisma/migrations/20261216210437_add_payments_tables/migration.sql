-- CreateEnum
CREATE TYPE "payment_attempt_status" AS ENUM ('OPEN', 'SUCCEEDED', 'FAILED', 'EXPIRED', 'REFUND_PENDING', 'REFUNDED', 'REFUND_FAILED');

-- AlterTable
ALTER TABLE "tournament_registration" ADD COLUMN     "hold_expires_at" TIMESTAMPTZ(6),
ADD COLUMN     "hold_generation" SMALLINT NOT NULL DEFAULT 1;

-- CreateTable
CREATE TABLE "payment_attempt" (
    "attempt_id" UUID NOT NULL DEFAULT uuidv7(),
    "registration_id" UUID NOT NULL,
    "hold_generation" SMALLINT NOT NULL,
    "attempt_number" SMALLINT NOT NULL,
    "provider" VARCHAR(32) NOT NULL,
    "provider_session_id" VARCHAR(128) NOT NULL,
    "provider_charge_id" VARCHAR(128),
    "checkout_url" TEXT NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'UAH',
    "status" "payment_attempt_status" NOT NULL DEFAULT 'OPEN',
    "failure_reason" VARCHAR(255),
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_attempt_pkey" PRIMARY KEY ("attempt_id")
);

-- CreateTable
CREATE TABLE "webhook_event" (
    "event_id" UUID NOT NULL DEFAULT uuidv7(),
    "provider" VARCHAR(32) NOT NULL,
    "provider_event_id" VARCHAR(128) NOT NULL,
    "event_type" VARCHAR(64) NOT NULL,
    "registration_id" UUID,
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "webhook_event_pkey" PRIMARY KEY ("event_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "uq_payment_attempt_provider_session_id" ON "payment_attempt"("provider_session_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_payment_attempt_provider_charge_id" ON "payment_attempt"("provider_charge_id");

-- CreateIndex
CREATE INDEX "idx_payment_attempt_registration_id" ON "payment_attempt"("registration_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_payment_attempt_reg_gen_num" ON "payment_attempt"("registration_id", "hold_generation", "attempt_number");

-- CreateIndex
CREATE INDEX "idx_webhook_event_registration_id" ON "webhook_event"("registration_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_webhook_event_provider_event" ON "webhook_event"("provider", "provider_event_id");

-- CreateIndex
CREATE INDEX "idx_tournament_registration_active_hold" ON "tournament_registration"("tournament_id", "payment_status", "hold_expires_at");

-- AddForeignKey
ALTER TABLE "payment_attempt" ADD CONSTRAINT "payment_attempt_registration_id_fkey" FOREIGN KEY ("registration_id") REFERENCES "tournament_registration"("tournament_registration_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "webhook_event" ADD CONSTRAINT "webhook_event_registration_id_fkey" FOREIGN KEY ("registration_id") REFERENCES "tournament_registration"("tournament_registration_id") ON DELETE SET NULL ON UPDATE NO ACTION;


-- CheckConstraints
ALTER TABLE "tournament_registration"
  ADD CONSTRAINT "chk_registration_hold_generation_positive"
    CHECK ("hold_generation" >= 1);

ALTER TABLE "payment_attempt"
  ADD CONSTRAINT "chk_payment_attempt_hold_generation_positive"
    CHECK ("hold_generation" >= 1),
  ADD CONSTRAINT "chk_payment_attempt_number_range"
    CHECK ("attempt_number" BETWEEN 1 AND 3),
  ADD CONSTRAINT "chk_payment_attempt_amount_positive"
    CHECK ("amount" > 0);

-- PartialIndex
CREATE INDEX "idx_payment_attempt_reconcile"
  ON "payment_attempt" ("status", "updated_at")
  WHERE "status" IN ('OPEN', 'REFUND_PENDING');
