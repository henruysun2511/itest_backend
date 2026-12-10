import { Body, Controller, Post } from '@nestjs/common';
import { Roles } from 'common/decorators';
import { UserRole } from 'common/enums';
import { ExamPrompts } from 'prompts/exam.prompt';

import { GeminiService } from './gemini.service';

@Controller('gemini')
export class GeminiController {
  constructor(private readonly geminiService: GeminiService) {}

  @Post('parse-exam')
  @Roles(UserRole.ADMIN, UserRole.TEACHER)
  async parseExamDocumentToJson(@Body('signedUrl') signedUrl: string) {
    return this.geminiService.generateText(ExamPrompts.EXTRACT_QUESTIONS, signedUrl);
  }
}
