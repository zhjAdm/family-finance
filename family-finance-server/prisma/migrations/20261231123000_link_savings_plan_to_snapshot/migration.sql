ALTER TABLE "finance_savings_plan"
  ADD COLUMN "linked_account_id" BIGINT,
  ADD COLUMN "linked_asset_type_id" BIGINT,
  ADD CONSTRAINT "finance_savings_plan_link_pair_check"
    CHECK (("linked_account_id" IS NULL) = ("linked_asset_type_id" IS NULL)),
  ADD CONSTRAINT "finance_savings_plan_linked_account_id_fkey"
    FOREIGN KEY ("linked_account_id") REFERENCES "finance_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "finance_savings_plan_linked_asset_type_id_fkey"
    FOREIGN KEY ("linked_asset_type_id") REFERENCES "finance_asset_type"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "finance_savings_plan_linked_account_id_key"
  ON "finance_savings_plan"("linked_account_id");
