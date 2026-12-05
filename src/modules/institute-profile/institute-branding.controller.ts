import { Controller, Get, Header, Inject, Param, StreamableFile } from '@nestjs/common';
import { AllowPasswordChange } from '../../common/decorators/allow-password-change.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { InstituteBrandingDto } from './dto/institute-branding.dto';
import { InstituteProfileService } from './institute-profile.service';
import { InstituteLogoService } from './institute-logo.service';

@Controller('institute/branding')
export class InstituteBrandingController {
  constructor(
    @Inject(InstituteProfileService) private readonly service: InstituteProfileService,
    @Inject(InstituteLogoService) private readonly logos: InstituteLogoService,
  ) {}

  @Get()
  @AllowPasswordChange()
  @Header('Cache-Control', 'private, no-store')
  own() {
    return this.service.getBranding();
  }

  @Get(':code')
  @Public()
  @Header('Cache-Control', 'no-store')
  byCode(@Param() params: InstituteBrandingDto) {
    return this.service.getBranding(params.code);
  }

  @Get(':code/logo')
  @Public()
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async logo(@Param() params: InstituteBrandingDto) {
    const { stream, contentType } = await this.logos.read(params.code);
    return new StreamableFile(stream, { type: contentType });
  }
}
