CREATE TYPE "AppDownloadTrack" AS ENUM ('GENERAL', 'JEEL_AL_SALAM');
ALTER TABLE "institutes" ADD COLUMN "app_download_track" "AppDownloadTrack" NOT NULL DEFAULT 'GENERAL';
