import { Global, Module } from '@nestjs/common';
import { EphemeralStoreService } from './ephemeral-store.service';

@Global()
@Module({
  providers: [EphemeralStoreService],
  exports: [EphemeralStoreService],
})
export class EphemeralModule {}
