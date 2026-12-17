import { describe, expect, it } from 'vitest';
import { NOTIFICATION_EVENT_DEFS, NOTIFICATION_EVENTS, maskRecipient, renderTemplate } from './notifications.js';

describe('notifications', () => {
  it('fills placeholders and drops unknown ones', () => {
    expect(renderTemplate('Dear guardian, {{studentName}} was absent on {{ date }}. {{missing}}', { studentName: 'Ali Khan', date: '18 Dec 2026' })).toBe(
      'Dear guardian, Ali Khan was absent on 18 Dec 2026.',
    );
  });

  it('masks email addresses and phone numbers', () => {
    expect(maskRecipient('ali@example.com')).toBe('a•••@example.com');
    expect(maskRecipient('+92 300 1234567')).toBe('•••• 4567');
    expect(maskRecipient('123')).toBe('••••');
  });

  it('only switches on channels an event can use, and uses only declared placeholders', () => {
    for (const e of NOTIFICATION_EVENTS) {
      const d = NOTIFICATION_EVENT_DEFS[e];
      expect(d.defaultOn.every((c) => d.channels.includes(c))).toBe(true);
      const used = [...`${d.subject} ${d.body}`.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]);
      expect(used.every((v) => d.variables.includes(v!))).toBe(true);
    }
  });
});
