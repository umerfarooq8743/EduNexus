import { describe, expect, it } from 'vitest';
import { coScholasticAreaSchema, saveCoScholasticSchema } from './co-scholastic.js';

const id = '0190a5b2-7c3d-7e4f-8a9b-0c1d2e3f4a5b';
const id2 = '0190a5b2-7c3d-7e4f-8a9b-0c1d2e3f4a5c';

describe('co-scholastic schemas', () => {
  it('needs a name and a usable grade scale', () => {
    const grades = [{ grade: 'A', descriptor: 'Outstanding' }, { grade: 'B', descriptor: 'Good' }];
    expect(coScholasticAreaSchema.parse({ name: ' Conduct ', grades })).toMatchObject({ name: 'Conduct', sortOrder: 0, isActive: true, description: null });
    expect(coScholasticAreaSchema.safeParse({ name: '', grades }).success).toBe(false);
    expect(coScholasticAreaSchema.safeParse({ name: 'Conduct', grades: grades.slice(0, 1) }).success).toBe(false);
    expect(coScholasticAreaSchema.safeParse({ name: 'Conduct', grades: [grades[0], { grade: 'a', descriptor: 'Again' }] }).success).toBe(false);
  });

  it('saves one grade per student and area; null clears it', () => {
    expect(saveCoScholasticSchema.parse({ records: [{ studentId: id, areaId: id2, grade: ' ' }] }).records[0]!.grade).toBeNull();
    expect(saveCoScholasticSchema.safeParse({ records: [] }).success).toBe(false);
    const twice = { studentId: id, areaId: id2, grade: 'A' };
    expect(saveCoScholasticSchema.safeParse({ records: [twice, twice] }).success).toBe(false);
  });
});
