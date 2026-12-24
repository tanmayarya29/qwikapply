import { ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import { MarkReadResultDto, NotificationPageDto, NotificationSettingsDto, PushPublicKeyDto, PushSubscribedDto, PushUnsubscribedDto, UnreadCountDto } from './dto/notification-response.dto';
import { Body, Controller, Delete, Get, Headers, Post, Put, Query } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { MarkReadDto, PushSubscribeDto, PushUnsubscribeDto, UpdateNotificationSettingsDto } from './notifications.dto';
import { NotificationsService } from './notifications.service';
import { PushService } from './push.service';

@Controller('notifications')
export class NotificationsController {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly push: PushService,
  ) {}

  @Get()
  @ApiOkResponse({ type: NotificationPageDto })
  list(@CurrentUser('sub') userId: string, @Query('cursor') cursor?: string, @Query('limit') limit?: string) {
    return this.notifications.list(userId, cursor || undefined, limit ? parseInt(limit, 10) : undefined);
  }

  @Post('read')
  @ApiCreatedResponse({ type: MarkReadResultDto })
  read(@CurrentUser('sub') userId: string, @Body() dto: MarkReadDto) {
    return this.notifications.markRead(userId, dto.ids, dto.all);
  }

  @Get('unread-count')
  @ApiOkResponse({ type: UnreadCountDto })
  unread(@CurrentUser('sub') userId: string) {
    return this.notifications.unreadCount(userId);
  }

  @Get('settings')
  @ApiOkResponse({ type: NotificationSettingsDto })
  settings(@CurrentUser('sub') userId: string) {
    return this.notifications.getSettings(userId);
  }

  @Put('settings')
  @ApiOkResponse({ type: NotificationSettingsDto })
  updateSettings(@CurrentUser('sub') userId: string, @Body() dto: UpdateNotificationSettingsDto) {
    return this.notifications.updateSettings(userId, { ...dto });
  }

  @Get('push/public-key')
  @ApiOkResponse({ type: PushPublicKeyDto })
  pushPublicKey() {
    return this.push.publicKey();
  }

  @Post('push/subscribe')
  @ApiCreatedResponse({ type: PushSubscribedDto })
  pushSubscribe(@CurrentUser('sub') userId: string, @Body() dto: PushSubscribeDto, @Headers('user-agent') ua?: string) {
    return this.push.subscribe(userId, dto, ua);
  }

  @Delete('push/subscribe')
  @ApiOkResponse({ type: PushUnsubscribedDto })
  pushUnsubscribe(@CurrentUser('sub') userId: string, @Body() dto: PushUnsubscribeDto) {
    return this.push.unsubscribe(userId, dto.endpoint);
  }
}
