-- AlterTable
ALTER TABLE "exams" ADD COLUMN     "needs_supervision" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "exam_supervisors" (
    "id" SERIAL NOT NULL,
    "institute_id" INTEGER NOT NULL,
    "exam_id" INTEGER NOT NULL,
    "user_id" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exam_supervisors_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "exam_supervisors_institute_id_user_id_idx" ON "exam_supervisors"("institute_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "exam_supervisors_institute_id_id_key" ON "exam_supervisors"("institute_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "exam_supervisors_exam_id_user_id_key" ON "exam_supervisors"("exam_id", "user_id");

-- AddForeignKey
ALTER TABLE "exam_supervisors" ADD CONSTRAINT "exam_supervisors_institute_id_fkey" FOREIGN KEY ("institute_id") REFERENCES "institutes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_supervisors" ADD CONSTRAINT "exam_supervisors_exam_id_fkey" FOREIGN KEY ("exam_id") REFERENCES "exams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_supervisors" ADD CONSTRAINT "exam_supervisors_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
