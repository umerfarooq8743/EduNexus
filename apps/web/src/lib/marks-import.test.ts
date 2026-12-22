import { describe, expect, it } from 'vitest';
import { marksTemplate, readMarksCsv } from './marks-import';

const students = [
  { id: 's1', admissionNumber: 'ADM-1', firstName: 'Amna', lastName: 'Khan', rollNumber: 1 },
  { id: 's2', admissionNumber: 'ADM-2', firstName: '=HYPER', lastName: 'Link', rollNumber: 2 },
  { id: 's3', admissionNumber: 'ADM-3', firstName: 'Sara', lastName: 'Ali, Jr', rollNumber: null },
];
const read = (body: string, header = 'Admission no.,Marks,Absent,Remarks') => readMarksCsv(`${header}\r\n${body}`, students, 50);

describe('readMarksCsv', () => {
  it('matches by admission number, reads absences and leaves blanks alone', () => {
    expect(read('adm-2,45.5,,Well done\r\nADM-1,AB,,\r\nADM-3,,,')).toEqual({
      marks: [{ studentId: 's2', marks: '45.5', absent: false, remarks: 'Well done' }, { studentId: 's1', marks: '', absent: true, remarks: null }],
      blank: 1,
      errors: [],
    });
    expect(read('ADM-1,,Yes,').marks[0]).toMatchObject({ absent: true });
  });

  it('reports every bad row with its line', () => {
    const { errors } = read('ADM-1,51,,\nADM-9,10,,\nADM-2,4 5,,\nADM-2,10,,\n,10,,\nADM-3,10,yes,');
    expect(errors).toHaveLength(6);
    expect(errors[0]).toMatch(/^Row 2 \(ADM-1\): 51 is more than the maximum of 50/);
    expect(errors[1]).toMatch(/no student/);
    expect(errors[3]).toMatch(/more than once/);
    expect(errors[5]).toMatch(/absent but also has marks/);
  });

  it('refuses files without the needed columns or without marks', () => {
    expect(readMarksCsv('', students, 50).errors).toEqual(['The file is empty.']);
    expect(read('Amna,10', 'Name,Marks').errors[0]).toMatch(/Admission no/);
    expect(read('ADM-1,,,').errors).toEqual(['The Marks column is empty.']);
  });
});

describe('marksTemplate', () => {
  it('can be read back, and never holds a live formula', () => {
    const csv = marksTemplate(students, { s1: { marks: '40', absent: false, remarks: '-good' }, s2: { marks: '', absent: true, remarks: '' }, s3: { marks: '0', absent: false, remarks: '' } });
    expect(csv).toContain("'=HYPER Link");
    expect(readMarksCsv(csv, students, 50)).toMatchObject({ errors: [], marks: [{ marks: '40', remarks: '-good' }, { absent: true }, { studentId: 's3', marks: '0' }] });
  });
});
