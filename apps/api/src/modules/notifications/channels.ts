import { Inject, Injectable, Logger } from '@nestjs/common';
import type { NotificationChannel } from '@school/shared';
import { ENV, type Env } from '../../config/env.js';
import { MailService } from '../auth/mail.service.js';

export interface OutboundMessage {
  channel: Exclude<NotificationChannel, 'IN_APP'>;
  to: string;
  subject: string | null;
  body: string;
}
export type SendResult =
  | { ok: true; provider: string; providerMessageId?: string }
  /** `skip`: the channel isn't set up on this server; retrying won't help. */
  | { ok: false; skip: boolean; error: string };

/** Last messages "sent" by the log providers (development and tests only; nothing is delivered). */
export const SMS_OUTBOX: OutboundMessage[] = [];

/**
 * Outbound channel adapters. Email goes through the existing mail service (log or SMTP). SMS and
 * WhatsApp use Twilio's REST API when configured; without credentials they report "not configured"
 * instead of pretending to deliver.
 */
@Injectable()
export class NotificationChannels {
  private readonly logger = new Logger('Notifications');

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly mail: MailService,
  ) {}

  /** What each channel can do on this server, for the settings screen. */
  status(): Record<Exclude<NotificationChannel, 'IN_APP'>, { configured: boolean; provider: string; note: string }> {
    const phone = (provider: Env['SMS_PROVIDER'], from: string | undefined, label: string) => {
      if (provider === 'none') return { configured: false, provider: 'none', note: `${label} is turned off on the server.` };
      if (provider === 'log') return { configured: true, provider: 'log', note: `Development mode: ${label} messages are logged, not delivered.` };
      const ok = Boolean(this.env.TWILIO_ACCOUNT_SID && this.env.TWILIO_AUTH_TOKEN && from);
      return { configured: ok, provider: 'twilio', note: ok ? `Sent through Twilio from ${from}.` : `Twilio needs TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and a sender number.` };
    };
    return {
      EMAIL: this.env.MAIL_TRANSPORT === 'smtp'
        ? { configured: Boolean(this.env.SMTP_HOST), provider: 'smtp', note: this.env.SMTP_HOST ? `Sent through ${this.env.SMTP_HOST}.` : 'SMTP needs SMTP_HOST.' }
        : { configured: true, provider: 'log', note: 'Development mode: emails are logged, not delivered.' },
      SMS: phone(this.env.SMS_PROVIDER, this.env.SMS_FROM, 'SMS'),
      WHATSAPP: phone(this.env.WHATSAPP_PROVIDER, this.env.WHATSAPP_FROM, 'WhatsApp'),
    };
  }

  async send(m: OutboundMessage): Promise<SendResult> {
    try {
      if (m.channel === 'EMAIL') {
        await this.mail.send({ to: m.to, subject: m.subject ?? 'Notification', text: m.body });
        return { ok: true, provider: this.env.MAIL_TRANSPORT };
      }
      const provider = m.channel === 'SMS' ? this.env.SMS_PROVIDER : this.env.WHATSAPP_PROVIDER;
      const label = m.channel === 'SMS' ? 'SMS' : 'WhatsApp';
      if (provider === 'none') return { ok: false, skip: true, error: `${label} isn't set up on the server.` };
      if (provider === 'log') {
        SMS_OUTBOX.push(m);
        if (SMS_OUTBOX.length > 100) SMS_OUTBOX.shift();
        if (this.env.NODE_ENV !== 'test') this.logger.log(`[${label}:log] to=${m.to} ${m.body.slice(0, 160)}`);
        return { ok: true, provider: 'log' };
      }
      return await this.twilio(m, label);
    } catch (e) {
      return { ok: false, skip: false, error: e instanceof Error ? e.message.slice(0, 300) : 'Sending failed.' };
    }
  }

  private async twilio(m: OutboundMessage, label: string): Promise<SendResult> {
    const sid = this.env.TWILIO_ACCOUNT_SID;
    const token = this.env.TWILIO_AUTH_TOKEN;
    const from = m.channel === 'SMS' ? this.env.SMS_FROM : this.env.WHATSAPP_FROM;
    if (!sid || !token || !from) return { ok: false, skip: true, error: `${label} through Twilio needs TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and a sender.` };
    const to = m.channel === 'WHATSAPP' && !m.to.startsWith('whatsapp:') ? `whatsapp:${m.to}` : m.to;
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
      method: 'POST',
      headers: { Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ To: to, From: from, Body: m.body }),
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => ({}))) as { sid?: string; message?: string };
    if (!res.ok) {
      // Authentication problems won't fix themselves; anything else is retried.
      return { ok: false, skip: res.status === 401 || res.status === 403, error: `Twilio ${res.status}: ${json.message ?? 'request failed'}`.slice(0, 300) };
    }
    return { ok: true, provider: 'twilio', providerMessageId: json.sid };
  }
}
