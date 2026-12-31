-- CreateTable
CREATE TABLE "finance_savings_plan" (
    "id" BIGSERIAL NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "target_amount" DECIMAL(18,2) NOT NULL,
    "target_date" DATE NOT NULL,

    CONSTRAINT "finance_savings_plan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "finance_savings_entry" (
    "id" BIGSERIAL NOT NULL,
    "plan_id" BIGINT NOT NULL,
    "account_id" BIGINT NOT NULL,
    "destination_account_id" BIGINT,
    "entry_date" DATE NOT NULL,
    "kind" VARCHAR(12) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,

    CONSTRAINT "finance_savings_entry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "finance_savings_batch" (
    "id" UUID NOT NULL,
    "signature" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "finance_savings_batch_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "finance_savings_plan_name_key" ON "finance_savings_plan"("name");

-- CreateIndex
CREATE INDEX "finance_savings_entry_plan_id_entry_date_idx" ON "finance_savings_entry"("plan_id", "entry_date");

-- CreateIndex
CREATE INDEX "finance_savings_entry_account_id_idx" ON "finance_savings_entry"("account_id");

-- CreateIndex
CREATE INDEX "finance_savings_entry_destination_account_id_idx" ON "finance_savings_entry"("destination_account_id");

-- AddForeignKey
ALTER TABLE "finance_savings_entry" ADD CONSTRAINT "finance_savings_entry_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "finance_savings_plan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finance_savings_entry" ADD CONSTRAINT "finance_savings_entry_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "finance_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finance_savings_entry" ADD CONSTRAINT "finance_savings_entry_destination_account_id_fkey" FOREIGN KEY ("destination_account_id") REFERENCES "finance_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
