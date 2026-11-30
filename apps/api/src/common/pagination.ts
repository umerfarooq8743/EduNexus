import { BadRequestException } from '@nestjs/common';

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

export interface PageQuery {
  page: number;
  pageSize: number;
  sortBy?: string;
  sortOrder: 'asc' | 'desc';
}

export function pageArgs(q: PageQuery): { skip: number; take: number } {
  return { skip: (q.page - 1) * q.pageSize, take: q.pageSize };
}

export function paginated<T>(items: T[], total: number, q: PageQuery): Paginated<T> {
  return {
    items,
    total,
    page: q.page,
    pageSize: q.pageSize,
    pageCount: Math.max(1, Math.ceil(total / q.pageSize)),
  };
}

/** Whitelisted ordering — never pass user input straight into orderBy. */
export function orderByFor(
  q: PageQuery,
  allowed: readonly string[],
  fallback: Record<string, 'asc' | 'desc'>[],
): Record<string, 'asc' | 'desc'>[] {
  if (!q.sortBy) return fallback;
  if (!allowed.includes(q.sortBy)) {
    throw new BadRequestException(`Sorting by "${q.sortBy}" is not supported.`);
  }
  return [{ [q.sortBy]: q.sortOrder }, { id: 'asc' }];
}

/** Case-insensitive OR search across the given fields. */
export function searchWhere(search: string | undefined, fields: readonly string[]): object {
  if (!search || fields.length === 0) return {};
  return { OR: fields.map((f) => ({ [f]: { contains: search, mode: 'insensitive' } })) };
}
