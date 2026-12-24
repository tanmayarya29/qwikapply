import { ApiOkResponse } from '@nestjs/swagger';
import { AuditEntryDto } from './dto/audit-response.dto';
import { Controller, Get, Query } from '@nestjs/common';
import { Roles } from '../../common/decorators/roles.decorator';
import { AuditService } from './audit.service';
import { AuditQueryDto } from './audit.dto';

@Controller('audit')
@Roles('admin')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  /** Admin: security events across all users. */
  @Get()
  @ApiOkResponse({ type: AuditEntryDto, isArray: true })
  list(@Query() q: AuditQueryDto) {
    return this.audit.list({
      userId: q.userId,
      action: q.action,
      limit: q.limit,
      before: q.before ? new Date(q.before) : undefined,
    });
  }
}
