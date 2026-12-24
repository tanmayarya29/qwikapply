import { Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { buildLoggerParams } from './logging.config';

@Module({
  imports: [LoggerModule.forRoot(buildLoggerParams())],
  exports: [LoggerModule],
})
export class AppLoggingModule {}
