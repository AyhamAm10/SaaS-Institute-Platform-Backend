import { BRAND_COLOR, BRAND_LOGO_URL, STORED_INSTITUTE_LOGO } from './dto/institute-branding.dto';

export interface InstituteBranding {
  code: string;
  name: string;
  logoUrl: string;
  primaryColor: string;
  secondaryColor: string;
}

export function asInstituteBranding({ code, name, logoUrl, primaryColor, secondaryColor }: InstituteBranding): InstituteBranding {
  const hasLegacyColors = primaryColor.toLowerCase() === '#1a73e8' && secondaryColor.toLowerCase() === '#34a853';
  const uploaded = STORED_INSTITUTE_LOGO.exec(logoUrl)?.[1];
  return {
    code,
    name,
    logoUrl: uploaded ? `/institute/branding/${code}/logo?v=${uploaded}` : BRAND_LOGO_URL.test(logoUrl) ? logoUrl : '',
    primaryColor: !hasLegacyColors && BRAND_COLOR.test(primaryColor) ? primaryColor : '#141416',
    secondaryColor: !hasLegacyColors && BRAND_COLOR.test(secondaryColor) ? secondaryColor : '#F16726',
  };
}
