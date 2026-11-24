import { Inject, Injectable } from '@nestjs/common';
import { Ensure } from '../../common/errors/ensure';
import { ErrorMessages } from '../../common/errors/error-messages';
import { StaffRepository } from './staff.repository';

/** The staff members with the supervisor role (the owner of "who may supervise an exam"). */
@Injectable()
export class SupervisorsService {
  constructor(@Inject(StaffRepository) private readonly staff: StaffRepository) {}

  /** Active supervisors of the institute (options of the exam form). */
  async listActive(): Promise<{ id: number; fullName: string }[]> {
    return this.staff.findActiveSupervisors();
  }

  /** Every id must be an active supervisor of the institute, else 400 `supervisor_invalid`. */
  async assertAllActive(ids: number[]): Promise<{ id: number; fullName: string }[]> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return [];
    const found = await this.staff.findActiveSupervisors(unique);
    Ensure.custom(found.length !== unique.length, ErrorMessages.get('supervisor_invalid'), 400);
    return found;
  }
}
