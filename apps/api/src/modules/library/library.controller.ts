import { Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  importBooksSchema,
  issueBookSchema,
  libraryBookListQuerySchema,
  libraryBookSchema,
  libraryCopiesSchema,
  libraryFineSchema,
  libraryLabelsQuerySchema,
  libraryLoanListQuerySchema,
  librarySettingsSchema,
  returnBookSchema,
  updateLibraryBookSchema,
  updateLibraryCopySchema,
  type ImportBooksInput,
  type IssueBookInput,
  type LibraryBookInput,
  type LibraryBookListQuery,
  type LibraryCopiesInput,
  type LibraryFineInput,
  type LibraryLabelsQuery,
  type LibraryLoanListQuery,
  type LibrarySettingsInput,
  type ReturnBookInput,
  type UpdateLibraryBookInput,
  type UpdateLibraryCopyInput,
} from '@school/validation';
import { ZodBody, ZodQuery } from '../../common/zod.js';
import type { DataScope } from '../access/access-context.js';
import { CurrentUser, RequirePermission, Scope, type AuthenticatedUser } from '../access/access.decorators.js';
import { LibraryService } from './library.service.js';

const uuid = new ParseUUIDPipe();

@ApiTags('Library')
@Controller('library')
export class LibraryController {
  constructor(private readonly library: LibraryService) {}

  @Get('settings')
  @RequirePermission('library:view')
  settings(@Scope() scope: DataScope) {
    return this.library.settings(scope);
  }

  @Put('settings')
  @RequirePermission('library:edit')
  saveSettings(@Scope() scope: DataScope, @ZodBody(librarySettingsSchema) body: LibrarySettingsInput) {
    return this.library.saveSettings(scope, body);
  }

  /** The signed-in student's own loans (self-service, read-only); `student` is null for staff accounts. */
  @Get('my-loans')
  @RequirePermission('library:view')
  myLoans(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser) {
    return this.library.myLoans(scope, user.id);
  }

  /** Copies for a sheet of barcode labels. */
  @Get('labels')
  @RequirePermission('library:view')
  labels(@Scope() scope: DataScope, @ZodQuery(libraryLabelsQuerySchema) q: LibraryLabelsQuery) {
    return this.library.labels(scope, q);
  }

  @Get('books')
  @RequirePermission('library:view')
  books(@Scope() scope: DataScope, @ZodQuery(libraryBookListQuerySchema) q: LibraryBookListQuery) {
    return this.library.books(scope, q);
  }

  @Get('books/:id')
  @RequirePermission('library:view')
  book(@Scope() scope: DataScope, @Param('id', uuid) id: string) {
    return this.library.book(scope, id);
  }

  @Post('books')
  @RequirePermission('library:create')
  createBook(@Scope() scope: DataScope, @ZodBody(libraryBookSchema) body: LibraryBookInput) {
    return this.library.createBook(scope, body);
  }

  @Post('books/import')
  @HttpCode(200)
  @RequirePermission('library:create')
  importBooks(@Scope() scope: DataScope, @ZodBody(importBooksSchema) body: ImportBooksInput) {
    return this.library.importBooks(scope, body);
  }

  @Put('books/:id')
  @RequirePermission('library:edit')
  updateBook(@Scope() scope: DataScope, @Param('id', uuid) id: string, @ZodBody(updateLibraryBookSchema) body: UpdateLibraryBookInput) {
    return this.library.updateBook(scope, id, body);
  }

  @Delete('books/:id')
  @HttpCode(204)
  @RequirePermission('library:delete')
  async removeBook(@Scope() scope: DataScope, @Param('id', uuid) id: string) {
    await this.library.removeBook(scope, id);
  }

  @Post('books/:id/copies')
  @RequirePermission('library:create')
  addCopies(@Scope() scope: DataScope, @Param('id', uuid) id: string, @ZodBody(libraryCopiesSchema) body: LibraryCopiesInput) {
    return this.library.addCopies(scope, id, body);
  }

  @Patch('copies/:id')
  @RequirePermission('library:edit')
  updateCopy(@Scope() scope: DataScope, @Param('id', uuid) id: string, @ZodBody(updateLibraryCopySchema) body: UpdateLibraryCopyInput) {
    return this.library.updateCopy(scope, id, body);
  }

  @Get('loans')
  @RequirePermission('library:view')
  loans(@Scope() scope: DataScope, @ZodQuery(libraryLoanListQuerySchema) q: LibraryLoanListQuery) {
    return this.library.loans(scope, q);
  }

  @Post('loans')
  @RequirePermission('library:create')
  issue(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @ZodBody(issueBookSchema) body: IssueBookInput) {
    return this.library.issue(scope, user.id, body);
  }

  @Post('loans/:id/renew')
  @RequirePermission('library:edit')
  renew(@Scope() scope: DataScope, @Param('id', uuid) id: string) {
    return this.library.renew(scope, id);
  }

  @Post('loans/:id/return')
  @RequirePermission('library:edit')
  return(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string, @ZodBody(returnBookSchema) body: ReturnBookInput) {
    return this.library.return(scope, user.id, id, body);
  }

  @Post('loans/:id/fine')
  @RequirePermission('library:edit')
  settleFine(@Scope() scope: DataScope, @CurrentUser() user: AuthenticatedUser, @Param('id', uuid) id: string, @ZodBody(libraryFineSchema) body: LibraryFineInput) {
    return this.library.settleFine(scope, user.id, id, body);
  }
}
