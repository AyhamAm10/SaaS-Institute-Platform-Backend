import type { Readable } from 'node:stream';
import { Inject, Injectable } from '@nestjs/common';
import { Ensure } from '../../common/errors/ensure';
import { ErrorMessages } from '../../common/errors/error-messages';
import { RequestContext } from '../../context/request-context';
import { FileCategory, type IncomingFile } from '../storage/dto/upload-file.dto';
import { StorageService } from '../storage/storage.service';
import { InstituteProfileRepository, type InstituteProfileData } from './institute-profile.repository';
import { STORED_INSTITUTE_LOGO } from './dto/institute-branding.dto';

function supportedLogo(file: IncomingFile): boolean {
  const { buffer, mimetype } = file;
  if (mimetype === 'image/png') return buffer.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
  if (mimetype === 'image/jpeg') return buffer.subarray(0, 3).toString('hex') === 'ffd8ff';
  return mimetype === 'image/webp' && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
}

@Injectable()
export class InstituteLogoService {
  constructor(
    @Inject(InstituteProfileRepository) private readonly repository: InstituteProfileRepository,
    @Inject(StorageService) private readonly storage: StorageService,
  ) {}

  async upload(file?: IncomingFile): Promise<InstituteProfileData> {
    Ensure.required(file, 'file');
    Ensure.custom(!supportedLogo(file), ErrorMessages.get('file_type_not_allowed'), 400);
    const uploaded = await this.storage.upload(FileCategory.INSTITUTE_LOGO, file);
    try {
      return await this.repository.updateProfile(RequestContext.getInstituteId(), { logoUrl: uploaded.url });
    } catch (error) {
      await this.storage.deleteOwnInstituteLogo(uploaded.url);
      throw error;
    }
  }

  async read(code: string): Promise<{ stream: Readable; contentType: string }> {
    const row = code === 'PLATFORM' ? null : await this.repository.findPublishedLogo(code);
    const fileName = row && STORED_INSTITUTE_LOGO.exec(row.logoUrl)?.[1];
    Ensure.exists(row, 'Institute');
    Ensure.exists(fileName, 'Logo');
    return this.storage.readInstituteLogo(row.id, fileName);
  }
}
