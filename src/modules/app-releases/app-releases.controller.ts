import { Body, Controller, DefaultValuePipe, Get, Header, Inject, Param, ParseEnumPipe, ParseIntPipe, Post, Query, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../../common/types/user-role.enum';
import { APK_CONTENT_TYPE, AppReleasesService, MAX_APK_BYTES, type IncomingApk } from './app-releases.service';
import { AndroidApp, PublishReleaseDto, ReleaseAppDto, ReleaseVersionDto } from './dto/app-release.dto';

@Controller('app-releases')
export class AppReleasesController {
  constructor(@Inject(AppReleasesService) private readonly service: AppReleasesService) {}

  @Get()
  @Roles(UserRole.SUPER_ADMIN)
  history() {
    return this.service.history();
  }

  @Get('readiness')
  @Roles(UserRole.SUPER_ADMIN)
  @Header('Cache-Control', 'no-store')
  async readiness(@Query() query: ReleaseAppDto) {
    await this.service.checkReadiness(query.app);
    return { ready: true };
  }

  @Post()
  @Roles(UserRole.SUPER_ADMIN)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_APK_BYTES, fields: 5, files: 1 } }))
  publish(@Body() dto: PublishReleaseDto, @UploadedFile() file?: IncomingApk) {
    return this.service.publish(dto, file);
  }

  @Get('active')
  @Public()
  @Header('Cache-Control', 'no-store')
  async active(@Query() query: ReleaseAppDto) {
    return { release: await this.service.active(query.app) };
  }

  @Get('check')
  @Public()
  @Header('Cache-Control', 'no-store')
  check(@Query() query: ReleaseVersionDto) {
    return this.service.check(query.app, query.versionCode);
  }

  @Get(':app/download')
  @Public()
  @Header('Cache-Control', 'no-store')
  async download(
    @Param('app', new ParseEnumPipe(AndroidApp)) app: AndroidApp,
    @Query('versionCode', new DefaultValuePipe(0), ParseIntPipe) versionCode: number,
  ) {
    const file = await this.service.download(app, versionCode);
    return new StreamableFile(file.stream, { type: APK_CONTENT_TYPE, length: file.size, disposition: `attachment; filename="${file.name}"` });
  }
}
