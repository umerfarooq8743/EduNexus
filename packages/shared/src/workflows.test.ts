import { describe, expect, it } from 'vitest';
import { WORKFLOW_MODULES, WORKFLOW_MODULE_HAS_AMOUNT, WORKFLOW_MODULE_LABELS, applicableSteps } from './workflows.js';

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

describe('workflow modules', () => {
  it('gives every module a distinct label and an amount flag', () => {
    const labels = WORKFLOW_MODULES.map((m) => WORKFLOW_MODULE_LABELS[m]);
    expect(labels.every((l) => typeof l === 'string' && l.length > 0)).toBe(true);
    expect(new Set(labels).size).toBe(WORKFLOW_MODULES.length);
    expect(WORKFLOW_MODULES.every((m) => typeof WORKFLOW_MODULE_HAS_AMOUNT[m] === 'boolean')).toBe(true);
  });
  it('lets only money records use amount steps', () => {
    expect(WORKFLOW_MODULES.filter((m) => WORKFLOW_MODULE_HAS_AMOUNT[m])).toEqual(['PURCHASE_ORDER', 'EXPENSE', 'FEE_REFUND']);
  });
});
