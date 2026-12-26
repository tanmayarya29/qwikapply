import { Module } from '@nestjs/common';
import { MatchingModule } from '../matching/matching.module';
import { OwnAiController } from './own-ai.controller';
import { OwnAiService } from './own-ai.service';

@Module({ imports: [MatchingModule], controllers: [OwnAiController], providers: [OwnAiService] })
export class OwnAiModule {}
