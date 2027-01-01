ALTER TABLE "finance_savings_plan"
  ADD COLUMN "owner_id" BIGINT,
  ADD CONSTRAINT "finance_savings_plan_owner_id_fkey"
    FOREIGN KEY ("owner_id") REFERENCES "finance_owner"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "finance_savings_plan_owner_id_idx" ON "finance_savings_plan"("owner_id");

CREATE UNIQUE INDEX "finance_savings_plan_linked_account_id_linked_asset_type_id_key"
  ON "finance_savings_plan"("linked_account_id", "linked_asset_type_id");

DROP INDEX "finance_savings_plan_linked_account_id_key";
