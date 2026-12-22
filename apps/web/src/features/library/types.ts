import type { LibraryCopyStatus, LibraryFineStatus } from '@school/shared';

export interface LibraryBook {
  id: string;
  campusId: string;
  title: string;
  author: string;
  isbn: string | null;
  publisher: string | null;
  category: string | null;
  shelf: string | null;
  price: number | null;
  isActive: boolean;
  campus: { id: string; name: string };
}
export interface LibraryBookRow extends LibraryBook {
  copyCount: number;
  availableCount: number;
}

export interface LibraryLoan {
  id: string;
  campusId: string;
  issuedOn: string;
  dueDate: string;
  renewals: number;
  returnedOn: string | null;
  isLost: boolean;
  fineAmount: number;
  fineStatus: LibraryFineStatus;
  fineNote: string | null;
  copy: { id: string; accessionNumber: string; book: { id: string; title: string; author: string; price: number | null } };
  student: { id: string; admissionNumber: string; firstName: string; lastName: string } | null;
  employee: { id: string; employeeNumber: string; firstName: string; lastName: string } | null;
}
export interface LibraryLoanRow extends LibraryLoan {
  isOverdue: boolean;
  fineToday: number;
  canRenew: boolean;
}

export interface LibraryBookDetail extends LibraryBook {
  copies: { id: string; accessionNumber: string; status: LibraryCopyStatus; note: string | null; loan: LibraryLoan | null }[];
}

export interface LibrarySettings {
  studentDays: number;
  staffDays: number;
  studentLimit: number;
  staffLimit: number;
  maxRenewals: number;
  finePerDay: number;
}
