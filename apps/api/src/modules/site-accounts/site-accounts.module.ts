import { Module } from '@nestjs/common';
import { ExtensionDeviceGuard } from '../extension/extension-device.guard';
import { SiteAccountsController } from './site-accounts.controller';
import { SiteAccountsService } from './site-accounts.service';

/** Signing in to job sites and creating accounts there, done by the extension in the user's own browser. */
@Module({
  controllers: [SiteAccountsController],
  providers: [SiteAccountsService, ExtensionDeviceGuard],
})
export class SiteAccountsModule {}
