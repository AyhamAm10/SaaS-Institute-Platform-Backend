import type { Readable } from 'node:stream';
import { Inject, Injectable } from '@nestjs/common';
import { Ensure } from '../../common/errors/ensure';
import { RequestContext } from '../../context/request-context';
import type { IncomingFile } from '../storage/dto/upload-file.dto';
import { StorageService } from '../storage/storage.service';
import { InstituteProfileRepository, type InstituteProfileData } from './institute-profile.repository';
import { STORED_INSTITUTE_LOGO } from './dto/institute-branding.dto';

@Injectable()
export class InstituteLogoService {
  constructor(
    @Inject(InstituteProfileRepository) private readonly repository: InstituteProfileRepository,
    @Inject(StorageService) private readonly storage: StorageService,
  ) {}

  async upload(file?: IncomingFile): Promise<InstituteProfileData> {
    Ensure.required(file, 'file');
    const instituteId = RequestContext.getInstituteId();
    const uploaded = await this.storage.uploadInstituteLogo(instituteId, file);
    try {
      return await this.repository.updateProfile(instituteId, { logoUrl: uploaded.url });
    } catch (error) {
      await this.storage.deleteInstituteLogo(instituteId, uploaded.url);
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
