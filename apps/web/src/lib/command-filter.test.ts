import { describe, expect, it } from 'vitest';
import { rankCommand } from './command-filter';

describe('rankCommand', () => {
  it('ranks exact prefixes above fuzzy look-alikes', () => {
    expect(rankCommand('Rooms', 'rooms')).toBeGreaterThan(
      rankCommand('Roles & permissions', 'rooms', ['rbac', 'access']),
    );
    expect(rankCommand('Roles & permissions', 'rooms', ['rbac', 'access'])).toBe(0);
  });
  it('prefers title prefix, then word start, then substring, then keywords', () => {
    expect(rankCommand('Audit logs', 'audit')).toBe(1);
    expect(rankCommand('Audit logs', 'logs')).toBe(0.8);
    expect(rankCommand('Classrooms', 'room')).toBe(0.6);
    expect(rankCommand('Users', 'staff', ['staff', 'accounts'])).toBe(0.4);
    expect(rankCommand('Users', 'xyz', ['staff'])).toBe(0);
  });
  it('shows everything for an empty query and ignores case/whitespace', () => {
    expect(rankCommand('Anything', '   ')).toBe(1);
    expect(rankCommand('Master data', '  MASTER ')).toBe(1);
  });
});
