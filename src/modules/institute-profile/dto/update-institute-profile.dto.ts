import { IsOptional, IsString, IsTimeZone, Matches, MaxLength, ValidateIf } from 'class-validator';
import { Transform } from 'class-transformer';
import { BRAND_COLOR, BRAND_LOGO_URL } from './institute-branding.dto';

export class UpdateInstituteProfileDto {
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @Matches(BRAND_LOGO_URL)
  @MaxLength(2048)
  logoUrl?: string;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @Matches(BRAND_COLOR)
  primaryColor?: string;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @Matches(BRAND_COLOR)
  secondaryColor?: string;

  @IsOptional()
  @IsString()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  name?: string;

  @IsOptional()
  @IsString()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  phone?: string;

  @IsOptional()
  @IsString()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  address?: string;

  @IsOptional()
  @IsString()
  @IsTimeZone()
  timezone?: string;
}

