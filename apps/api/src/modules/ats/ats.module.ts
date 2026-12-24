import { Module } from '@nestjs/common';
import { AtsRegistry } from './ats.registry';

@Module({
  providers: [AtsRegistry],
  exports: [AtsRegistry],
})
export class AtsModule {}
