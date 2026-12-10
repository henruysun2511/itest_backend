import { Body, Controller, Delete, ForbiddenException, Post, UploadedFile } from '@nestjs/common';
import { FileUploadInterceptor, PdfUploadInterceptor } from 'common/interceptors';
import { Roles, User } from 'common/decorators';
import { UserRole } from 'common/enums';
import { IAccountRequest } from 'shared/interfaces';
import { env } from 'config';
import { ApiBearerAuth } from '@nestjs/swagger';
import { SwaggerDoc } from 'common/swagger';

import { StorageService } from '../services/storage.service';
import { DeleteDto, SignedUrlDto } from '../dtos';

@ApiBearerAuth()
@Controller('storage')
export class StorageController {
  constructor(private readonly storageService: StorageService) {}

  // @Post('exam-pdf')
  // @PdfUploadInterceptor()
  // async uploadExamPdf(@UploadedFile() file: Express.Multer.File, @Body('folder') folder?: string) {
  //   return this.storageService.uploadFile(file, env.SUPABASE_STORAGE_BUCKET_EXAM, { folder });
  // }

  @SwaggerDoc({
    summary: 'Delete exam PDF',
    description: 'Delete an exam PDF file from the exam bucket.',
    bodyType: DeleteDto,
    status: 200
  })
  @Delete('exam-pdf')
  async deleteExamPdf(@Body('filePath') filePath: string, @User() account: IAccountRequest) {
    this.assertFileAccess(filePath, account);
    return this.storageService.deleteFile(filePath, env.SUPABASE_STORAGE_BUCKET_EXAM);
  }
  @Post('student-answer-file')
  @Roles(UserRole.STUDENT)
  @FileUploadInterceptor()
  async uploadStudentAnswerFile(@UploadedFile() file: Express.Multer.File, @User() account: IAccountRequest) {
    return this.storageService.uploadFile(file, env.SUPABASE_STORAGE_BUCKET_EXAM, {
      folder: 'student_answer/' + account.accountId
    });
  }

  @Post('exam-pdf-exams')
  @Roles(UserRole.ADMIN, UserRole.TEACHER)
  @PdfUploadInterceptor()
  async uploadExamPdfExams(@UploadedFile() file: Express.Multer.File) {
    return this.storageService.uploadFile(file, env.SUPABASE_STORAGE_BUCKET_EXAM, { folder: 'exams' });
  }

  @SwaggerDoc({
    summary: 'Get signedUrl',
    bodyType: SignedUrlDto,
    status: 200
  })
  @Post('signed-url')
  async getSignedUrl(@Body() dto: SignedUrlDto, @User() account: IAccountRequest) {
    this.assertFileAccess(dto.filePath, account);
    if (account.roleName === UserRole.STUDENT && dto.bucket !== env.SUPABASE_STORAGE_BUCKET_EXAM)
      throw new ForbiddenException('Không có quyền truy cập tệp');
    return this.storageService.getSignedUrl(dto);
  }

  private assertFileAccess(filePath: string, account: IAccountRequest) {
    if (
      typeof filePath !== 'string' ||
      !filePath ||
      filePath.includes('\\') ||
      filePath.split('/').some((part) => !part || part === '.' || part === '..')
    ) {
      throw new ForbiddenException('Không có quyền truy cập tệp');
    }
    if (account?.roleName === UserRole.ADMIN || account?.roleName === UserRole.TEACHER) return;
    // Newly uploaded student attachments have an owner-specific namespace.
    // Never authorize a legacy unowned path by prefix alone.
    const prefix = 'student_answer/' + account?.accountId + '/';
    if (
      account?.roleName !== UserRole.STUDENT ||
      !account.accountId ||
      !filePath.startsWith(prefix) ||
      !/^[0-9a-f-]{36}\.pdf$/i.test(filePath.slice(prefix.length))
    ) {
      throw new ForbiddenException('Không có quyền truy cập tệp');
    }
  }

  // @Post('image')
  // @ImageUploadInterceptor('image', 5120) // 5MB
  // async uploadImage(@UploadedFile() file: Express.Multer.File, @Body('folder') folder?: string) {
  //   if (!file) throw new BadRequestException('Vui lòng upload ảnh!');
  //   return this.storageService.uploadFile(file, { folder });
  // }

  // @Post('excel')
  // @ExcelUploadInterceptor('document', 10240) // 10MB
  // async uploadExcel(@UploadedFile() file: Express.Multer.File, @Body('folder') folder?: string) {
  //   if (!file) throw new BadRequestException('Vui lòng upload file Excel!');
  //   return this.storageService.uploadFile(file, { folder });
  // }
}
