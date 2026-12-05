import { Transform } from 'class-transformer';
import { Matches } from 'class-validator';
import { INSTITUTE_CODE_PATTERN, normalizeInstituteCode } from '../../../common/types/institute-code';

export const BRAND_COLOR = /^#[0-9a-f]{6}$/i;
export const STORED_INSTITUTE_LOGO = /^\/files\/institute-logo\/([a-f0-9-]{36}\.(?:png|jpg|webp))$/;
export const BRAND_LOGO_URL = /^(?:https:\/\/[^\s]+|\/brand\/logo-mark\.png|\/files\/institute-logo\/[a-f0-9-]{36}\.(?:png|jpg|webp))?$/i;

export class InstituteBrandingDto {
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? normalizeInstituteCode(value) : value)
  @Matches(INSTITUTE_CODE_PATTERN)
  code: string;
}
