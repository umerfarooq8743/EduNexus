import type { UserStatus } from '@school/shared';

export function statusVariant(status: UserStatus): 'success' | 'warning' | 'destructive' | 'muted' {
  switch (status) {
    case 'ACTIVE':
      return 'success';
    case 'INVITED':
      return 'warning';
    case 'SUSPENDED':
      return 'destructive';
    default:
      return 'muted';
  }
}
