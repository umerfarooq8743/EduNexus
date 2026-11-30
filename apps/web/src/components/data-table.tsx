'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  columnVisibilityFeature,
  rowSortingFeature,
  tableFeatures,
  useTable,
  type ColumnDef,
  type SortingState,
  type ColumnVisibilityState as VisibilityState,
  type RowData,
} from '@tanstack/react-table';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Inbox,
  Search,
  X,
} from 'lucide-react';
import { Button } from '@school/ui/button';
import { Input } from '@school/ui/form-controls';
import {
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@school/ui/display';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@school/ui/overlays';
import { cn } from '@school/ui/lib/utils';
import { api, type Paginated } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useDebounced } from '@/lib/hooks';
import { EmptyState } from './page-header';

export const tableFeatureSet = tableFeatures({ rowSortingFeature, columnVisibilityFeature });
export type AppColumnDef<T extends RowData> = ColumnDef<typeof tableFeatureSet, T> & {
  /** Server-side sort field (must be whitelisted by the API). */
  meta?: { sortField?: string; className?: string; label?: string };
};

const EMPTY: never[] = [];

export interface DataTableProps<T extends RowData & { id: string }> {
  /** API path returning Paginated<T>, e.g. "/master-data/classes". */
  endpoint: string;
  queryKey: readonly unknown[];
  columns: AppColumnDef<T>[];
  /** Extra query params (filters). */
  params?: Record<string, string | number | boolean | undefined>;
  searchPlaceholder?: string;
  toolbar?: ReactNode;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: ReactNode;
  onRowClick?: (row: T) => void;
  pageSize?: number;
}

/**
 * Server-driven table: search, sorting and pagination are executed by the API so large
 * datasets stay fast and permission/campus scoping is always applied server-side.
 */
export function DataTable<T extends RowData & { id: string }>({
  endpoint,
  queryKey,
  columns,
  params,
  searchPlaceholder = 'Search…',
  toolbar,
  emptyTitle = 'No records yet',
  emptyDescription,
  emptyAction,
  onRowClick,
  pageSize = 20,
}: DataTableProps<T>) {
  const { campusId } = useSession();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounced(search, 300);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>({});

  const sort = sorting[0];
  const sortField = sort
    ? (columns.find((c) => c.id === sort.id)?.meta?.sortField ?? sort.id)
    : undefined;

  const query = useQuery({
    queryKey: [
      ...queryKey,
      campusId,
      { page, pageSize, search: debouncedSearch, sortField, desc: sort?.desc, params },
    ],
    queryFn: () =>
      api.get<Paginated<T>>(endpoint, {
        page,
        pageSize,
        search: debouncedSearch || undefined,
        sortBy: sortField,
        sortOrder: sort ? (sort.desc ? 'desc' : 'asc') : undefined,
        ...params,
      }),
    placeholderData: keepPreviousData,
  });

  const stableColumns = useMemo(() => columns, [columns]);
  const table = useTable({
    features: tableFeatureSet,
    columns: stableColumns,
    data: query.data?.items ?? (EMPTY as T[]),
    getRowId: (row) => row.id,
    manualSorting: true,
    enableSortingRemoval: true,
    state: { sorting, columnVisibility },
    onSortingChange: (updater) => {
      setSorting(updater);
      setPage(1);
    },
    onColumnVisibilityChange: setColumnVisibility,
  });

  const data = query.data;
  const rows = table.getRowModel().rows;

  return (
    <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
      <div className="flex flex-col gap-2 border-b p-3 sm:flex-row sm:items-center">
        <div className="relative w-full sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder={searchPlaceholder}
            aria-label="Search"
            className="pl-9 pr-8"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
              aria-label="Clear search"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
        <div className="flex flex-1 flex-wrap items-center gap-2">{toolbar}</div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="ml-auto">
              <Columns3 /> Columns
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuLabel>Visible columns</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {table
              .getAllLeafColumns()
              .filter((c) => c.getCanHide())
              .map((column) => (
                <DropdownMenuCheckboxItem
                  key={column.id}
                  checked={column.getIsVisible()}
                  onCheckedChange={(v) => column.toggleVisibility(!!v)}
                  onSelect={(e) => e.preventDefault()}
                >
                  {(column.columnDef as AppColumnDef<T>).meta?.label ??
                    (typeof column.columnDef.header === 'string'
                      ? column.columnDef.header
                      : column.id)}
                </DropdownMenuCheckboxItem>
              ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <Table>
        <TableHeader>
          {table.getHeaderGroups().map((group) => (
            <TableRow key={group.id} className="hover:bg-transparent">
              {group.headers.map((header) => {
                const canSort =
                  header.column.getCanSort() &&
                  (header.column.columnDef as AppColumnDef<T>).meta?.sortField !== undefined;
                const dir = header.column.getIsSorted();
                return (
                  <TableHead
                    key={header.id}
                    className={(header.column.columnDef as AppColumnDef<T>).meta?.className}
                    aria-sort={
                      dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : undefined
                    }
                  >
                    {header.isPlaceholder ? null : canSort ? (
                      <button
                        type="button"
                        onClick={header.column.getToggleSortingHandler()}
                        className="-ml-1 inline-flex items-center gap-1 rounded px-1 py-0.5 uppercase hover:text-foreground"
                      >
                        <table.FlexRender header={header} />
                        {dir === 'asc' ? (
                          <ArrowUp className="size-3.5" />
                        ) : dir === 'desc' ? (
                          <ArrowDown className="size-3.5" />
                        ) : (
                          <ArrowUpDown className="size-3.5 opacity-40" />
                        )}
                      </button>
                    ) : (
                      <table.FlexRender header={header} />
                    )}
                  </TableHead>
                );
              })}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {query.isLoading ? (
            Array.from({ length: 6 }).map((_, i) => (
              <TableRow key={i} className="hover:bg-transparent">
                {table.getVisibleLeafColumns().map((c) => (
                  <TableCell key={c.id}>
                    <Skeleton className="h-4 w-3/4" />
                  </TableCell>
                ))}
              </TableRow>
            ))
          ) : rows.length === 0 ? (
            <TableRow className="hover:bg-transparent">
              <TableCell
                colSpan={table.getVisibleLeafColumns().length}
                className="whitespace-normal"
              >
                <EmptyState
                  icon={Inbox}
                  title={debouncedSearch ? 'No matching records' : emptyTitle}
                  description={debouncedSearch ? 'Try a different search term.' : emptyDescription}
                  action={debouncedSearch ? undefined : emptyAction}
                />
              </TableCell>
            </TableRow>
          ) : (
            rows.map((row) => (
              <TableRow
                key={row.id}
                onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                className={cn(
                  onRowClick && 'cursor-pointer',
                  query.isPlaceholderData && 'opacity-60',
                )}
              >
                {row.getVisibleCells().map((cell) => (
                  <TableCell
                    key={cell.id}
                    className={(cell.column.columnDef as AppColumnDef<T>).meta?.className}
                  >
                    <table.FlexRender cell={cell} />
                  </TableCell>
                ))}
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>

      <div className="flex flex-col items-center justify-between gap-2 border-t px-4 py-3 text-sm text-muted-foreground sm:flex-row">
        <span aria-live="polite">
          {data
            ? data.total === 0
              ? 'No records'
              : `Showing ${(data.page - 1) * data.pageSize + 1}–${Math.min(data.page * data.pageSize, data.total)} of ${data.total.toLocaleString()}`
            : ' '}
        </span>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            disabled={!data || data.page <= 1}
            aria-label="Previous page"
          >
            <ChevronLeft /> Previous
          </Button>
          <span className="tabular-nums">
            Page {data?.page ?? 1} of {data?.pageCount ?? 1}
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setPage((p) => p + 1)}
            disabled={!data || data.page >= data.pageCount}
            aria-label="Next page"
          >
            Next <ChevronRight />
          </Button>
        </div>
      </div>
    </div>
  );
}
