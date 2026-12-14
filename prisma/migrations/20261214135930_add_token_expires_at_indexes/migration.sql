-- CreateIndex
CREATE INDEX "idx_auth_token_expires_at" ON "auth_token"("expires_at");

-- CreateIndex
CREATE INDEX "idx_refresh_token_expires_at" ON "refresh_token"("expires_at");
