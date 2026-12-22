-- CreateEnum
CREATE TYPE "LibraryCopyStatus" AS ENUM ('AVAILABLE', 'ON_LOAN', 'LOST', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "LibraryFineStatus" AS ENUM ('NONE', 'DUE', 'PAID', 'WAIVED');

-- AlterEnum
ALTER TYPE "JournalSource" ADD VALUE 'LIBRARY_FINE';

-- CreateTable
CREATE TABLE "library_settings" (
    "organization_id" UUID NOT NULL,
    "student_days" INTEGER NOT NULL DEFAULT 14,
    "staff_days" INTEGER NOT NULL DEFAULT 30,
    "student_limit" INTEGER NOT NULL DEFAULT 3,
    "staff_limit" INTEGER NOT NULL DEFAULT 5,
    "max_renewals" INTEGER NOT NULL DEFAULT 1,
    "fine_per_day" DECIMAL(8,2) NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "library_settings_pkey" PRIMARY KEY ("organization_id")
);

-- CreateTable
CREATE TABLE "library_books" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "author" VARCHAR(150) NOT NULL,
    "isbn" VARCHAR(20),
    "publisher" VARCHAR(150),
    "category" VARCHAR(80),
    "shelf" VARCHAR(40),
    "price" DECIMAL(12,2),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "library_books_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "library_copies" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "book_id" UUID NOT NULL,
    "accession_number" VARCHAR(30) NOT NULL,
    "status" "LibraryCopyStatus" NOT NULL DEFAULT 'AVAILABLE',
    "note" VARCHAR(300),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "library_copies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "library_loans" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID NOT NULL,
    "copy_id" UUID NOT NULL,
    "student_id" UUID,
    "employee_id" UUID,
    "issued_on" DATE NOT NULL,
    "due_date" DATE NOT NULL,
    "renewals" INTEGER NOT NULL DEFAULT 0,
    "issued_by_id" UUID NOT NULL,
    "returned_on" DATE,
    "returned_by_id" UUID,
    "is_lost" BOOLEAN NOT NULL DEFAULT false,
    "fine_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "fine_status" "LibraryFineStatus" NOT NULL DEFAULT 'NONE',
    "fine_note" VARCHAR(300),
    "paid_on" DATE,
    "payment_method" "PaymentMethod",
    "payment_reference" VARCHAR(80),
    "fine_settled_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "library_loans_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "library_books_organization_id_campus_id_title_idx" ON "library_books"("organization_id", "campus_id", "title");

-- CreateIndex
CREATE INDEX "library_copies_book_id_status_idx" ON "library_copies"("book_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "library_copies_organization_id_accession_number_key" ON "library_copies"("organization_id", "accession_number");

-- CreateIndex
CREATE INDEX "library_loans_organization_id_campus_id_returned_on_due_dat_idx" ON "library_loans"("organization_id", "campus_id", "returned_on", "due_date");

-- CreateIndex
CREATE INDEX "library_loans_student_id_idx" ON "library_loans"("student_id");

-- CreateIndex
CREATE INDEX "library_loans_employee_id_idx" ON "library_loans"("employee_id");

-- AddForeignKey
ALTER TABLE "library_settings" ADD CONSTRAINT "library_settings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "library_books" ADD CONSTRAINT "library_books_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "library_books" ADD CONSTRAINT "library_books_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "library_copies" ADD CONSTRAINT "library_copies_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "library_copies" ADD CONSTRAINT "library_copies_book_id_fkey" FOREIGN KEY ("book_id") REFERENCES "library_books"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "library_loans" ADD CONSTRAINT "library_loans_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "library_loans" ADD CONSTRAINT "library_loans_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "library_loans" ADD CONSTRAINT "library_loans_copy_id_fkey" FOREIGN KEY ("copy_id") REFERENCES "library_copies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "library_loans" ADD CONSTRAINT "library_loans_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "library_loans" ADD CONSTRAINT "library_loans_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "library_loans" ADD CONSTRAINT "library_loans_issued_by_id_fkey" FOREIGN KEY ("issued_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "library_loans" ADD CONSTRAINT "library_loans_returned_by_id_fkey" FOREIGN KEY ("returned_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "library_loans" ADD CONSTRAINT "library_loans_fine_settled_by_id_fkey" FOREIGN KEY ("fine_settled_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ── Hand-written integrity rules ─────────────────────────────────────────────

-- A copy can be in only one person's hands at a time.
CREATE UNIQUE INDEX "library_loans_one_open_per_copy" ON "library_loans"("copy_id") WHERE "returned_on" IS NULL;

ALTER TABLE "library_settings" ADD CONSTRAINT "library_settings_values" CHECK ("student_days" > 0 AND "staff_days" > 0 AND "student_limit" > 0 AND "staff_limit" > 0 AND "max_renewals" >= 0 AND "fine_per_day" >= 0);
ALTER TABLE "library_books" ADD CONSTRAINT "library_books_price" CHECK ("price" IS NULL OR "price" >= 0);
ALTER TABLE "library_loans"
  ADD CONSTRAINT "library_loans_one_borrower" CHECK (("student_id" IS NULL) <> ("employee_id" IS NULL)),
  ADD CONSTRAINT "library_loans_dates" CHECK ("due_date" >= "issued_on" AND ("returned_on" IS NULL OR "returned_on" >= "issued_on")),
  ADD CONSTRAINT "library_loans_return" CHECK (("returned_on" IS NULL) = ("returned_by_id" IS NULL) AND ("returned_on" IS NOT NULL OR NOT "is_lost")),
  ADD CONSTRAINT "library_loans_fine" CHECK (
    "fine_amount" >= 0
    AND ("fine_status" = 'NONE') = ("fine_amount" = 0)
    AND ("fine_status" = 'NONE' OR "returned_on" IS NOT NULL)
    AND ("fine_status" IN ('PAID', 'WAIVED')) = ("fine_settled_by_id" IS NOT NULL)
    AND ("fine_status" = 'PAID') = ("paid_on" IS NOT NULL AND "payment_method" IS NOT NULL)
  );
