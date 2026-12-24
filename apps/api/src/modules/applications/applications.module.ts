import { Module } from '@nestjs/common';
import { ApplicationsService } from './applications.service';
import { ApplicationsController } from './applications.controller';
import { AgentsModule } from '../agents/agents.module';
import { QueueModule } from '../queue/queue.module';

@Module({
  imports: [AgentsModule, QueueModule],
  controllers: [ApplicationsController],
  providers: [ApplicationsService],
  exports: [ApplicationsService],
})
export class ApplicationsModule {}

