import { Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiTags } from '@nestjs/swagger';
import { DOCUMENT_MAX_BYTES } from '@school/shared';
import { documentListQuerySchema, documentUploadSchema, type DocumentListQuery, type DocumentUploadInput } from '@school/validation';
import type { Response } from 'express';
import { ZodBody, ZodQuery } from '../../common/zod.js';
import type { AccessContext, DataScope } from '../access/access-context.js';
import { Access, CurrentUser, RequirePermission, Scope, type AuthenticatedUser } from '../access/access.decorators.js';
import { DocumentsService, type UploadedDocument } from './documents.service.js';

const uuid = new ParseUUIDPipe();

@ApiTags('Documents')
@Controller('documents')
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Get()
  @RequirePermission('documents:view')
  list(@Scope() scope: DataScope, @Access() access: AccessContext, @ZodQuery(documentListQuerySchema) q: DocumentListQuery) {
    return this.documents.list(scope, access, q);
  }

  /** multipart/form-data with the file in `file`. It is read only after the permission check. */
  @Post()
  @ApiConsumes('multipart/form-data')
  @RequirePermission('documents:create')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: DOCUMENT_MAX_BYTES, files: 1, fields: 10, fieldSize: 2_000 } }))
  upload(@Scope() scope: DataScope, @Access() access: AccessContext, @CurrentUser() user: AuthenticatedUser, @ZodBody(documentUploadSchema) body: DocumentUploadInput, @UploadedFile() file?: UploadedDocument) {
    return this.documents.upload(scope, access, user.id, body, file);
  }

  /** Always sent as an attachment, so a stored file never runs as a page of this site. */
  @Post(':id/download')
  @HttpCode(200)
  @RequirePermission('documents:download')
  async download(@Scope() scope: DataScope, @Access() access: AccessContext, @Param('id', uuid) id: string, @Res({ passthrough: true }) res: Response) {
    const { fileName, mimeType, data } = await this.documents.download(scope, access, id);
    res.attachment(fileName);
    res.setHeader('cache-control', 'private, no-store');
    return new StreamableFile(data, { type: mimeType, length: data.length });
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('documents:delete')
  async remove(@Scope() scope: DataScope, @Access() access: AccessContext, @Param('id', uuid) id: string) {
    await this.documents.remove(scope, access, id);
  }
}
