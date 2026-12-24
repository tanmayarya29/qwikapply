import { Injectable, Logger } from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import { escapeHtml, NotificationChannel, NotificationInput, NotificationTarget } from '../notification.types';

@Injectable()
export class EmailChannel implements NotificationChannel {
  readonly id = 'email';
  private readonly logger = new Logger(EmailChannel.name);
  private transporter: nodemailer.Transporter | null = null;

  isEnabled(): boolean {
    return !!process.env.SMTP_HOST;
  }

  canReach(user: NotificationTarget): boolean {
    return !!user.email;
  }

  private getTransporter(): nodemailer.Transporter {
    if (!this.transporter) {
      const port = parseInt(process.env.SMTP_PORT || '587', 10);
      this.transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port,
        secure: port === 465,
        auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
      });
    }
    return this.transporter;
  }

  static render(n: NotificationInput): { subject: string; text: string; html: string } {
    // Strip newlines from the subject to prevent header injection from scraped titles.
    const subject = `[QwikApply] ${n.title}`.replace(/[\r\n]+/g, ' ').slice(0, 200);
    const text = [n.title, n.body, n.link].filter(Boolean).join('\n\n');
    const link = n.link && /^https?:\/\//i.test(n.link) ? n.link : null;
    const html =
      `<p><strong>${escapeHtml(n.title)}</strong></p>` +
      (n.body ? `<p>${escapeHtml(n.body).replace(/\n/g, '<br>')}</p>` : '') +
      (link ? `<p><a href="${escapeHtml(link)}">Open in QwikApply</a></p>` : '');
    return { subject, text, html };
  }

  async send(user: NotificationTarget, n: NotificationInput): Promise<void> {
    if (!user.email) return;
    const { subject, text, html } = EmailChannel.render(n);
    await this.getTransporter().sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to: user.email,
      subject,
      text,
      html,
    });
  }
}
