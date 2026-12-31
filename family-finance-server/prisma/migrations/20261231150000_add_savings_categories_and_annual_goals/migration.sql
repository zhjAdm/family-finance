CREATE TABLE "finance_savings_category" (
  "id" BIGSERIAL PRIMARY KEY,
  "name" VARCHAR(50) NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT true
);

CREATE UNIQUE INDEX "finance_savings_category_name_key" ON "finance_savings_category"("name");

ALTER TABLE "finance_savings_plan"
  ADD COLUMN "category_id" BIGINT,
  ADD CONSTRAINT "finance_savings_plan_category_id_fkey"
    FOREIGN KEY ("category_id") REFERENCES "finance_savings_category"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "finance_savings_annual_goal" (
  "plan_id" BIGINT NOT NULL,
  "year" INTEGER NOT NULL CHECK ("year" BETWEEN 1900 AND 9998),
  "target_amount" DECIMAL(18,2) NOT NULL CHECK ("target_amount" > 0),
  "zero_baseline" BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY ("plan_id", "year"),
  CONSTRAINT "finance_savings_annual_goal_plan_id_fkey"
    FOREIGN KEY ("plan_id") REFERENCES "finance_savings_plan"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "finance_savings_annual_goal_year_idx" ON "finance_savings_annual_goal"("year");
