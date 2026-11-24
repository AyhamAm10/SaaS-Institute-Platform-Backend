import { Controller, Get, Inject } from '@nestjs/common';
import { ExamsService } from './exams.service';
import { RequirePermission } from '../../common/decorators/permissions.decorator';
import { SUPERVISION_VIEW } from '../../common/types/permissions';

/** What a supervisor sees: her own supervisions and nothing else. */
@Controller('supervision')
export class SupervisionController {
  constructor(@Inject(ExamsService) private readonly exams: ExamsService) {}

  /** Her exams from today on, soonest first, with the section, subject and the other supervisors. */
  @Get('my')
  @RequirePermission(SUPERVISION_VIEW)
  async my() {
    return this.exams.mySupervisions();
  }
}
