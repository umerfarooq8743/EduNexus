import { describe, expect, it } from 'vitest';
import { applicableSteps } from './workflows.js';

describe('applicableSteps', () => {
  const steps = [
    { name: 'Head of department', roleId: 'r1' },
    { name: 'Principal', roleId: 'r2', minAmount: 50_000 },
    { name: 'Finance', roleId: 'r3', minAmount: 0 },
  ];
  it('keeps unconditional steps and resolves amount thresholds', () => {
    expect(applicableSteps(steps, 10_000).map((s) => s.name)).toEqual(['Head of department', 'Finance']);
    expect(applicableSteps(steps, 50_000).map((s) => s.name)).toEqual(['Head of department', 'Principal', 'Finance']);
  });
  it('skips amount steps when the request has no amount', () => {
    expect(applicableSteps(steps, null).map((s) => s.name)).toEqual(['Head of department']);
  });
});
