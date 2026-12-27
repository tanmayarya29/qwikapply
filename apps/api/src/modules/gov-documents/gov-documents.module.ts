import { Module } from '@nestjs/common';
import { ExtensionDeviceGuard } from '../extension/extension-device.guard';
import { GovDocumentsController, GovFormController } from './gov-documents.controller';
import { GovDocumentsService } from './gov-documents.service';

@Module({ controllers: [GovDocumentsController, GovFormController], providers: [GovDocumentsService, ExtensionDeviceGuard], exports: [GovDocumentsService] })
export class GovDocumentsModule {}
