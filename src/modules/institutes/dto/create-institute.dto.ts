import {
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsTimeZone,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Transform } from 'class-transformer';
import {
  INSTITUTE_CODE_PATTERN,
  normalizeInstituteCode,
} from '../../../common/types/institute-code';
import { BRAND_COLOR, BRAND_LOGO_URL } from '../../institute-profile/dto/institute-branding.dto';

/**
 * DTO for creating an institute and its initial administrator account.
 */
import { AppDownloadTrack } from '@prisma/client';

export class CreateInstituteDto {
  @IsOptional()
  @IsEnum(AppDownloadTrack)
  appDownloadTrack?: AppDownloadTrack;

  // ── Institute Details ──────────────────────────────────────────────
  @IsNotEmpty()
  @IsString()
  name: string;

  /** Login code; generated automatically when omitted. */
  @IsOptional()
  @IsString()
  @Transform(({ value }) =>
    typeof value === 'string' ? normalizeInstituteCode(value) : value,
  )
  @Matches(INSTITUTE_CODE_PATTERN)
  code?: string;

  /** IANA time zone, e.g. Asia/Damascus (default). */
  @IsOptional()
  @IsTimeZone()
  timezone?: string;

  @IsOptional()
  @Matches(BRAND_LOGO_URL)
  @MaxLength(2048)
  logoUrl?: string;

  @IsOptional()
  @Matches(BRAND_COLOR)
  primaryColor?: string;

  @IsOptional()
  @Matches(BRAND_COLOR)
  secondaryColor?: string;

  @IsNotEmpty()
  @IsString()
  phone: string;

  @IsNotEmpty()
  @IsString()
  address: string;

  // ── Admin User Details ─────────────────────────────────────────────
  @IsNotEmpty()
  @IsString()
  adminFullName: string;

  @IsNotEmpty()
  @IsString()
  adminPhone: string;

  @IsNotEmpty()
  @IsString()
  @MinLength(6)
  adminPassword: string;
}
