ALTER TABLE "finance_savings_entry"
  ADD COLUMN "contributor_id" BIGINT,
  ADD COLUMN "joint_contribution" BOOLEAN NOT NULL DEFAULT false,
  ADD CONSTRAINT "finance_savings_entry_contributor_id_fkey"
    FOREIGN KEY ("contributor_id") REFERENCES "finance_owner"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "finance_savings_entry_contributor_kind_check"
    CHECK (
      ("contributor_id" IS NULL AND NOT "joint_contribution") OR
      ("kind" IN ('DEPOSIT', 'WITHDRAW') AND NOT ("contributor_id" IS NOT NULL AND "joint_contribution"))
    );

CREATE INDEX "finance_savings_entry_contributor_id_idx" ON "finance_savings_entry"("contributor_id");
