import { Inject, Injectable, Logger } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import { ENV, type Env } from '../../config/env.js';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
  attachments?: { filename: string; content: Buffer; contentType: string }[];
}

/**
 * Outbound email adapter.
 * - `log` transport (development/test): messages are logged and kept in an in-memory outbox.
 * - `smtp` transport: delivered through the configured SMTP server.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger('Mail');
  private transporter: Transporter | undefined;
  /** Last messages sent with the log transport (inspected by integration tests). */
  readonly outbox: MailMessage[] = [];

  constructor(@Inject(ENV) private readonly env: Env) {}

  async send(message: MailMessage): Promise<void> {
    if (this.env.MAIL_TRANSPORT === 'log') {
      this.outbox.push(message);
      if (this.outbox.length > 50) this.outbox.shift();
      if (this.env.NODE_ENV !== 'test') {
        this.logger.log(
          `[mail:log] to=${message.to} subject="${message.subject}"\n${message.text}`,
        );
      }
      return;
    }
    if (!this.env.SMTP_HOST) {
      throw new Error('MAIL_TRANSPORT=smtp requires SMTP_HOST to be configured');
    }
    this.transporter ??= nodemailer.createTransport({
      host: this.env.SMTP_HOST,
      port: this.env.SMTP_PORT ?? 587,
      secure: (this.env.SMTP_PORT ?? 587) === 465,
      auth: this.env.SMTP_USER
        ? { user: this.env.SMTP_USER, pass: this.env.SMTP_PASSWORD }
        : undefined,
    });
    await this.transporter.sendMail({ from: this.env.MAIL_FROM, ...message });
  }
}
