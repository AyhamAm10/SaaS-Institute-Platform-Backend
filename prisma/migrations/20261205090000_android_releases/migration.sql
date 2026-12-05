CREATE TABLE "android_releases" (
    "id" SERIAL NOT NULL,
    "app" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "version_code" INTEGER NOT NULL,
    "release_notes" TEXT NOT NULL,
    "mandatory" BOOLEAN NOT NULL DEFAULT false,
    "file_name" TEXT NOT NULL,
    "original_name" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "downloads" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "android_releases_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "android_releases_app_version_code_key" ON "android_releases"("app", "version_code");
