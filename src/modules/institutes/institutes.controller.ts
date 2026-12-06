import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { IncomingFile } from '../storage/dto/upload-file.dto';
import { MAX_UPLOAD_BYTES } from '../storage/storage.service';
import { InstitutesService } from './institutes.service';
import { CreateInstituteDto } from './dto/create-institute.dto';
import { UpdateInstituteDto } from './dto/update-institute.dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../../common/types/user-role.enum';
import { InstituteQueryDto } from './dto/institute-query.dto';
import { InstituteWithAdminResponse } from './dto/institute-response.dto';

/**
 * Controller for Institute management — restricted to SUPER_ADMIN role.
 */
@Controller('institutes')
@Roles(UserRole.SUPER_ADMIN)
export class InstitutesController {
  constructor(
    @Inject(InstitutesService)
    private readonly institutesService: InstitutesService,
  ) {}

  /**
   * Create a new institute and provision its admin account.
   */
  @Post()
  @UseInterceptors(FileInterceptor('logo', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  async create(
    @Body() dto: CreateInstituteDto,
    @UploadedFile() logo?: IncomingFile,
  ): Promise<InstituteWithAdminResponse> {
    return this.institutesService.createInstitute(dto, logo);
  }

  /**
   * List all institutes (paginated with optional search).
   */
  @Get()
  async findAll(@Query() query: InstituteQueryDto) {
    return this.institutesService.findAll(query, query.search);
  }

  /**
   * Get an institute by ID.
   */
  @Get(':id')
  async findById(@Param('id', ParseIntPipe) id: number) {
    return this.institutesService.findById(id);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async delete(@Param('id', ParseIntPipe) id: number): Promise<void> {
    await this.institutesService.delete(id);
  }

  /**
   * Update institute details (name, login code, branding, contact).
   */
  @Patch(':id')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(FileInterceptor('logo', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  async update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateInstituteDto,
    @UploadedFile() logo?: IncomingFile,
  ) {
    return this.institutesService.update(id, dto, logo);
  }
}
