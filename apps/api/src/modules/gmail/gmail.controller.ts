import { ApiOkResponse } from '@nestjs/swagger';
import { GmailAuthUrlDto, GmailStatusDto } from './dto/gmail-response.dto';
import { BadRequestException, Controller, Get, Post, Body, Query, Res } from '@nestjs/common';
import { GmailService } from './gmail.service';
import { ConfigService } from '@nestjs/config';
import { Public } from '../../common/decorators/public.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ConfigureImapDto, SendCustomEmailDto } from './dto/gmail.dto';
import { Response } from 'express';

@Controller('gmail')
export class GmailController {
  constructor(
    private readonly gmail: GmailService,
    private readonly config: ConfigService,
  ) {}

  private get webUrl(): string {
    // WEB_URL may be a comma-separated list; the first entry is the primary app URL
    return this.config.get<string>('WEB_URL', 'http://localhost:3000').split(',')[0].trim();
  }

  /**
   * Get Gmail integration status.
   */
  @Get('status')
  @ApiOkResponse({ type: GmailStatusDto })
  async getStatus(@CurrentUser('sub') userId: string) {
    return this.gmail.getStatus(userId);
  }

  /**
   * Start OAuth2 flow. Returns the Google consent URL for the client to navigate to
   * (a browser redirect cannot carry the Bearer token, so the redirect happens client-side).
   */
  @Get('auth')
  @ApiOkResponse({ type: GmailAuthUrlDto })
  async startAuth(@CurrentUser('sub') userId: string, @Query('send') send: string | undefined) {
    const url = await this.gmail.getAuthUrl(userId, send === 'true');
    if (!url) {
      throw new BadRequestException('Signing in with Google isn’t set up on this server. Use an app password instead.');
    }
    return { url };
  }

  /**
   * OAuth2 callback from Google. Unauthenticated by nature (browser redirect from Google);
   * the user is identified by the single-use server-side `state` nonce.
   */
  @Public()
  @Get('callback')
  async handleCallback(@Query('code') code: string, @Query('state') state: string, @Res() res: Response) {
    try {
      await this.gmail.handleOAuthCallback(code, state);
      return res.redirect(`${this.webUrl}/settings?gmailLinked=true#email`);
    } catch {
      return res.redirect(`${this.webUrl}/settings?gmailError=true#email`);
    }
  }

  /**
   * Configure via IMAP app password (no GCP needed).
   */
  @Post('imap')
  async configureIMAP(@CurrentUser('sub') userId: string, @Body() body: ConfigureImapDto) {
    await this.gmail.configureIMAP(userId, body.email, body.appPassword);
    return { configured: true, mode: 'imap' };
  }

  @Post('disconnect')
  async disconnect(@CurrentUser('sub') userId: string) {
    await this.gmail.disconnect(userId);
    return { configured: false };
  }

  /**
   * Check for recent OTP codes.
   */
  @Get('otp')
  async checkOTP(@CurrentUser('sub') userId: string) {
    const otp = await this.gmail.checkForOTP(userId);
    return { found: !!otp, otp };
  }

  /**
   * Get job alert emails.
   */
  @Get('alerts')
  async getJobAlerts(@CurrentUser('sub') userId: string) {
    const alerts = await this.gmail.getJobAlerts(userId);
    return { alerts, count: alerts.length };
  }

  /**
   * Run a live integration test (sends and reads back an email verification code).
   */
  @Post('test')
  async runTest(@CurrentUser('sub') userId: string) {
    return this.gmail.runIntegrationTest(userId);
  }

  /**
   * Fetch the single most recent message from the user's inbox.
   */
  @Get('latest')
  async getLatestMessage(@CurrentUser('sub') userId: string) {
    const msg = await this.gmail.getLatestMessage(userId);
    if (!msg) {
      return { success: false, message: 'No messages found or unable to access inbox' };
    }
    return { success: true, latest: msg };
  }

  /**
   * Send a custom test email. The recipient can only be the user's own linked mailbox.
   */
  @Post('send-custom')
  async sendCustom(@CurrentUser('sub') userId: string, @Body() body: SendCustomEmailDto) {
    return this.gmail.sendCustomEmail(userId, body.to, body.message);
  }
}
