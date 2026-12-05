import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Patch,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { MAX_UPLOAD_BYTES } from '../storage/storage.service';
import type { IncomingFile } from '../storage/dto/upload-file.dto';
import { RequireResource } from '../../common/decorators/permissions.decorator';
import { Resource } from '../../common/types/permissions';
import { InstituteProfileService } from './institute-profile.service';
import { UpdateInstituteProfileDto } from './dto/update-institute-profile.dto';
import { InstituteLogoService } from './institute-logo.service';

@Controller('institute/profile')
@RequireResource(Resource.Settings)
export class InstituteProfileController {
  constructor(
    @Inject(InstituteProfileService)
    private readonly service: InstituteProfileService,
    @Inject(InstituteLogoService)
    private readonly logos: InstituteLogoService,
  ) {}

  @Get()
  async getProfile() {
    return this.service.getProfile();
  }

  @Patch()
  @HttpCode(HttpStatus.OK)
  async updateProfile(@Body() dto: UpdateInstituteProfileDto) {
    return this.service.updateProfile(dto);
  }

  @Post('logo')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, fields: 0, files: 1 } }))
  async uploadLogo(@UploadedFile() file?: IncomingFile) {
    return this.logos.upload(file);
  }
}

