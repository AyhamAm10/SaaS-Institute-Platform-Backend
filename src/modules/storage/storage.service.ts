import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { Inject, Injectable } from '@nestjs/common';
import { RequestContext } from '../../context/request-context';
import { Ensure } from '../../common/errors/ensure';
import { ErrorMessages } from '../../common/errors/error-messages';
import { STORAGE_DRIVER } from './storage-driver';
import type { StorageDriver } from './storage-driver';
import {
  FileCategory,
  IncomingFile,
  UploadedFileResponse,
} from './dto/upload-file.dto';

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

/** Allowed upload types → stored file extension. */
const ALLOWED_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

const FILE_NAME_PATTERN = /^[0-9a-f-]{36}\.(jpg|png|webp|pdf)$/;

function isLogoImage({ buffer, mimetype }: IncomingFile): boolean {
  if (mimetype === 'image/png') return buffer.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
  if (mimetype === 'image/jpeg') return buffer.subarray(0, 3).toString('hex') === 'ffd8ff';
  return mimetype === 'image/webp' && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
}

/**
 * Tenant-isolated file storage. Every key is prefixed with the caller's
 * institute (`institutes/<instituteId>/…`) and files can only be read back
 * by the same institute.
 */
@Injectable()
export class StorageService {
  constructor(@Inject(STORAGE_DRIVER) private readonly driver: StorageDriver) {}

  putAndroidRelease(fileName: string, content: Buffer, contentType: string): Promise<void> {
    return this.driver.put(this.androidKey(fileName), content, contentType);
  }

  readAndroidRelease(fileName: string): Promise<Readable | null> {
    return this.driver.get(this.androidKey(fileName));
  }

  deleteAndroidRelease(fileName: string): Promise<void> {
    return this.driver.delete(this.androidKey(fileName));
  }

  private androidKey(fileName: string): string {
    Ensure.custom(!/^[a-f0-9-]{36}\.apk$/.test(fileName), ErrorMessages.get('file_not_found'), 404);
    return `platform/android-releases/${fileName}`;
  }

  async upload(
    category: FileCategory,
    file: IncomingFile | undefined,
  ): Promise<UploadedFileResponse> {
    Ensure.required(file, 'file');
    return this.uploadForInstitute(RequestContext.getInstituteId(), category, file);
  }

  uploadInstituteLogo(instituteId: number, file: IncomingFile): Promise<UploadedFileResponse> {
    return this.uploadForInstitute(instituteId, FileCategory.INSTITUTE_LOGO, file);
  }

  private async uploadForInstitute(instituteId: number, category: FileCategory, file: IncomingFile): Promise<UploadedFileResponse> {
    const extension = ALLOWED_TYPES[file.mimetype];
    Ensure.custom(!extension, ErrorMessages.get('file_type_not_allowed'), 400);
    if (category === FileCategory.INSTITUTE_LOGO) {
      Ensure.custom(!isLogoImage(file), ErrorMessages.get('file_type_not_allowed'), 400);
    }
    Ensure.custom(
      file.size > MAX_UPLOAD_BYTES,
      ErrorMessages.get('file_too_large'),
      400,
    );

    const fileName = `${randomUUID()}.${extension}`;
    const key = `institutes/${instituteId}/${category}/${fileName}`;
    await this.driver.put(key, file.buffer, file.mimetype);

    return {
      key,
      url: `/files/${category}/${fileName}`,
      contentType: file.mimetype,
      size: file.size,
    };
  }

  /** Opens a file of the caller's institute. */
  async read(
    category: FileCategory,
    fileName: string,
  ): Promise<{ stream: Readable; contentType: string }> {
    return this.readForInstitute(RequestContext.getInstituteId(), category, fileName);
  }

  async readInstituteLogo(instituteId: number, fileName: string): Promise<{ stream: Readable; contentType: string }> {
    return this.readForInstitute(instituteId, FileCategory.INSTITUTE_LOGO, fileName);
  }

  async deleteInstituteLogo(instituteId: number, path: string): Promise<void> {
    const fileName = path.split('/').pop() ?? '';
    Ensure.custom(!FILE_NAME_PATTERN.test(fileName), ErrorMessages.get('file_not_found'), 404);
    await this.driver.delete(`institutes/${instituteId}/${FileCategory.INSTITUTE_LOGO}/${fileName}`);
  }

  private async readForInstitute(instituteId: number, category: FileCategory, fileName: string): Promise<{ stream: Readable; contentType: string }> {
    Ensure.custom(
      !FILE_NAME_PATTERN.test(fileName),
      ErrorMessages.get('file_not_found'),
      404,
    );
    const stream = await this.driver.get(`institutes/${instituteId}/${category}/${fileName}`);
    Ensure.custom(!stream, ErrorMessages.get('file_not_found'), 404);

    const extension = fileName.split('.').pop()!;
    const contentType = Object.keys(ALLOWED_TYPES).find(
      (type) => ALLOWED_TYPES[type] === extension,
    )!;
    return { stream: stream!, contentType };
  }

}
