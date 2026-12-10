import { BadRequestException, Body, Controller, Post } from '@nestjs/common';
import { Roles } from 'common/decorators';
import { UserRole } from 'common/enums';
import { env } from 'config';
import { ExamPrompts } from 'prompts/exam.prompt';

import { GeminiService } from './gemini.service';

@Controller('gemini')
export class GeminiController {
  constructor(private readonly geminiService: GeminiService) {}

  @Post('parse-exam')
  @Roles(UserRole.ADMIN, UserRole.TEACHER)
  async parseExamDocumentToJson(@Body('signedUrl') signedUrl: string) {
    if (typeof signedUrl !== 'string' || !signedUrl.trim()) throw new BadRequestException('Không có file PDF');
    let url: URL;
    let storage: URL;
    try {
      url = new URL(signedUrl);
      storage = new URL(env.SUPABASE_URL);
    } catch {
      throw new BadRequestException('Đường dẫn PDF không hợp lệ');
    }
    const bucket = env.SUPABASE_STORAGE_BUCKET_EXAM;
    const prefix = '/storage/v1/object/sign/' + encodeURIComponent(bucket) + '/exams/';
    const objectKey = url.pathname.slice(prefix.length);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.origin !== storage.origin ||
      url.username ||
      url.password ||
      url.hash ||
      !bucket ||
      !url.pathname.startsWith(prefix) ||
      !/^[0-9a-f-]{36}\.pdf$/i.test(objectKey) ||
      !url.searchParams.get('token')
    ) {
      throw new BadRequestException('Đường dẫn PDF không thuộc vùng lưu trữ đề thi');
    }
    return this.geminiService.generateText(ExamPrompts.EXTRACT_QUESTIONS, url.toString());
  }
}
