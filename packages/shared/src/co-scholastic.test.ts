import { describe, expect, it } from 'vitest';
import { coScholasticEntries, coScholasticScaleProblem, DEFAULT_CO_SCHOLASTIC_GRADES, missingCoScholasticGrades, removedGrades } from './co-scholastic.js';

describe('co-scholastic grade scales', () => {
  it('accepts the default scale and rejects short, long, blank or repeated grades', () => {
    expect(coScholasticScaleProblem(DEFAULT_CO_SCHOLASTIC_GRADES)).toBeNull();
    expect(coScholasticScaleProblem([{ grade: 'A', descriptor: 'Good' }])).toMatch(/at least 2/);
    expect(coScholasticScaleProblem(Array.from({ length: 11 }, (_, i) => ({ grade: `G${i}`, descriptor: 'x' })))).toMatch(/at most 10/);
    expect(coScholasticScaleProblem([{ grade: ' ', descriptor: 'x' }, { grade: 'B', descriptor: 'y' }])).toMatch(/needs a code/);
    expect(coScholasticScaleProblem([{ grade: 'A', descriptor: ' ' }, { grade: 'B', descriptor: 'y' }])).toMatch(/Describe what grade A/);
    expect(coScholasticScaleProblem([{ grade: 'a', descriptor: 'x' }, { grade: 'A', descriptor: 'y' }])).toMatch(/more than once/);
    expect(coScholasticScaleProblem([{ grade: 'ABCDEFGHIJK', descriptor: 'x' }, { grade: 'B', descriptor: 'y' }])).toMatch(/10 characters/);
  });

  it('lists grade codes a changed scale no longer offers', () => {
    expect(removedGrades(DEFAULT_CO_SCHOLASTIC_GRADES, [{ grade: 'A', descriptor: 'Top' }, { grade: 'B', descriptor: 'Fine' }])).toEqual(['C', 'D', 'E']);
    expect(removedGrades([{ grade: 'A', descriptor: 'x' }], [{ grade: 'A', descriptor: 'renamed' }])).toEqual([]);
  });

  it('turns grades into report-card lines in area order with descriptors', () => {
    const areas = [
      { id: 'sport', name: 'Sports', sortOrder: 2, grades: [{ grade: 'A', descriptor: 'Excellent' }, { grade: 'B', descriptor: 'Fair' }] },
      { id: 'conduct', name: 'Conduct', sortOrder: 1, grades: DEFAULT_CO_SCHOLASTIC_GRADES },
      { id: 'art', name: 'Art', sortOrder: 2, grades: DEFAULT_CO_SCHOLASTIC_GRADES },
    ];
    expect(
      coScholasticEntries(areas, [
        { areaId: 'sport', grade: 'B' },
        { areaId: 'gone', grade: 'A' },
        { areaId: 'art', grade: 'C', remarks: 'Creative' },
        { areaId: 'conduct', grade: 'A' },
      ]),
    ).toEqual([
      { area: 'Conduct', grade: 'A', descriptor: 'Outstanding', remarks: null },
      { area: 'Art', grade: 'C', descriptor: 'Good', remarks: 'Creative' },
      { area: 'Sports', grade: 'B', descriptor: 'Fair', remarks: null },
    ]);
  });

  it('counts missing student × area grades', () => {
    expect(missingCoScholasticGrades(['s1', 's2'], ['a', 'b'], [{ studentId: 's1', areaId: 'a' }, { studentId: 's2', areaId: 'b' }, { studentId: 'x', areaId: 'a' }])).toBe(2);
    expect(missingCoScholasticGrades(['s1'], [], [])).toBe(0);
  });
});
