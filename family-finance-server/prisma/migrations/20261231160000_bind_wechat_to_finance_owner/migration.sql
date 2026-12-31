CREATE TABLE "finance_wechat_owner_binding" (
  "openid" VARCHAR(128) PRIMARY KEY,
  "owner_id" BIGINT NOT NULL,
  CONSTRAINT "finance_wechat_owner_binding_owner_id_fkey"
    FOREIGN KEY ("owner_id") REFERENCES "finance_owner"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "finance_wechat_owner_binding_owner_id_key" ON "finance_wechat_owner_binding"("owner_id");
