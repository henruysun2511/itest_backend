import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Optional,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseInterceptors
} from '@nestjs/common';
import { ResponseMessage, Roles, User } from 'common/decorators';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiQuery } from '@nestjs/swagger';
import { SwaggerDoc } from 'common/swagger';
import { IAccountRequest } from 'shared/interfaces';
import { Request, Response } from 'express';
import { ExamAttemptStatus, FraudLevel, FraudType } from 'generated/prisma/enums';
import { ImageUploadInterceptor } from 'common/interceptors';
import { SAFE_MESSAGES } from 'common/constants';
import { ExamSessionTeacherService } from 'modules/exam-session-teacher/services/exam-session-teacher.service';
import { UserRole } from 'common/enums';

import { VerifyFacePeriodicallyDto } from '../dtos/verify-face-periodically.dto';
import { ExamProcessingTimeInterceptor } from '../interceptors/exam-processing-time.interceptor';
import { ExamAttemptService } from '../services/exam-attempt.service';
import {
  EnableRetakePermissionDto,
  ForceSubmitSelectedDto,
  ReportFraudDto,
  SaveDraftDto,
  SaveStudentAnswerDto,
  SubmitExamDto,
  SetPauseStateDto,
  ExamAttemptBySessionSearchDto
} from '../dtos';

@ApiBearerAuth()
@Controller('exam-attempts')
export class ExamAttemptController {
  constructor(
    private readonly examAttemptService: ExamAttemptService,
    @Optional() private readonly examSessionTeacherService?: ExamSessionTeacherService
  ) {}

  private async assertSupervisor(examSessionId: string, account: IAccountRequest) {
    if (account?.roleName === UserRole.ADMIN) return;
    if (
      account?.roleName === UserRole.TEACHER &&
      (await this.examSessionTeacherService?.isTeacherAssignedToSession(account.accountId, examSessionId))
    )
      return;
    throw new ForbiddenException('Không có quyền giám sát ca thi');
  }

  private async assertOwnAttempt(examAttemptId: string, account: IAccountRequest, reportMissingAsNotFound = false) {
    if (account?.roleName !== UserRole.STUDENT || !account.numberCode)
      throw new ForbiddenException('Không có quyền thực hiện thao tác');
    const attempt = await this.examAttemptService.findByIdWithStudent(examAttemptId);
    if (!attempt && reportMissingAsNotFound) throw new NotFoundException(SAFE_MESSAGES.NOT_FOUND);
    if (!attempt || attempt.studentId !== account.numberCode)
      throw new ForbiddenException('Không có quyền thao tác lượt thi');
  }

  @SwaggerDoc({
    summary: 'Get exam attempts by exam session',
    description: 'Retrieve attempt list by exam session with optional status/fraudLevel filters.',
    status: 200
  })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 10 })
  @ApiQuery({ name: 'status', required: false, enum: ExamAttemptStatus })
  @ApiQuery({ name: 'fraudLevel', required: false, enum: FraudLevel })
  @Get('exam-sessions/:examSessionId')
  @Roles(UserRole.ADMIN, UserRole.TEACHER)
  @ResponseMessage('Lấy danh sách lượt thi theo ca thi thành công')
  async findManyByExamSessionId(
    @Param('examSessionId', ParseUUIDPipe) examSessionId: string,
    @Query() query: ExamAttemptBySessionSearchDto,
    @User() account: IAccountRequest
  ) {
    if (account?.roleName !== UserRole.ADMIN && account?.roleName !== UserRole.TEACHER) {
      throw new ForbiddenException('Không có quyền giám sát ca thi');
    }
    await this.examAttemptService.assertSessionExists(examSessionId);
    await this.assertSupervisor(examSessionId, account);
    return this.examAttemptService.findManyByExamSessionId(examSessionId, query);
  }

  @SwaggerDoc({
    summary: 'Manual save student answers',
    bodyType: SaveStudentAnswerDto,
    status: 200
  })
  @Post('save-answers/:examSessionId')
  @ResponseMessage('Lưu thành công')
  async save(
    @Param('examSessionId') examSessionId: string,
    @Body() dto: SaveStudentAnswerDto,
    @User() account: IAccountRequest
  ) {
    await this.assertSupervisor(examSessionId, account);
    return this.examAttemptService.manualSaveStudentAnswers(examSessionId, dto);
  }

  @Get(':exam-sessions/:examSessionId/me')
  @Roles(UserRole.STUDENT)
  @ResponseMessage('Lấy ra thông tin thành công')
  async getAttemptByExamSessionIdAndStudentId(
    @Param('examSessionId') examSessionId: string,
    @User() account: IAccountRequest
  ) {
    return this.examAttemptService.findByStudentIdAndExamSessionId(account.numberCode!, examSessionId);
  }
  @SwaggerDoc({
    summary: 'Set Exam-Attempt Pause State',
    bodyType: SetPauseStateDto
  })
  @Patch(':examSessionId/:studentId/pause-state')
  @ResponseMessage('Thay đổi trạng thái thành công')
  async setPauseState(
    @Param('examSessionId') examSessionId: string,
    @Param('studentId') studentId: string,
    @Body() dto: SetPauseStateDto,
    @User() account: IAccountRequest
  ) {
    await this.assertSupervisor(examSessionId, account);
    return this.examAttemptService.setPauseState(examSessionId, studentId, dto.isPaused);
  }

  @SwaggerDoc({
    summary: 'Force submit  exam attempts',
    bodyType: ForceSubmitSelectedDto
  })
  @Roles(UserRole.ADMIN, UserRole.TEACHER)
  @Post(':examSessionId/force-submit/selected')
  @ResponseMessage('Thu bài thành công')
  async forceSubmitSelected(
    @Param('examSessionId') examSessionId: string,
    @Body() dto: ForceSubmitSelectedDto,
    @User() account: IAccountRequest
  ) {
    await this.assertSupervisor(examSessionId, account);
    return this.examAttemptService.forceSubmitExamAttempts(examSessionId, dto);
  }

  @SwaggerDoc({
    summary: 'Save draft answers',
    bodyType: SaveDraftDto,
    status: 201
  })
  @Post('draft')
  @Roles(UserRole.STUDENT)
  @UseInterceptors(ExamProcessingTimeInterceptor)
  async saveDraft(@Body() dto: SaveDraftDto, @User() account: IAccountRequest) {
    return this.examAttemptService.saveDraft(dto.examSessionId, account.numberCode!, dto.changes);
  }

  @SwaggerDoc({
    summary: 'Submit exam attempt',
    bodyType: SubmitExamDto,
    status: 200
  })
  @Post(':examSessionId/submit')
  @Roles(UserRole.STUDENT)
  @UseInterceptors(ExamProcessingTimeInterceptor)
  @ResponseMessage('Nộp bài thành công')
  async submitExam(
    @Param('examSessionId') examSessionId: string,
    @Body() dto: SubmitExamDto,
    @User() account: IAccountRequest,
    @Res({ passthrough: true }) response: Response
  ) {
    const timing: { committedAt?: number } | undefined = process.env.PROJECT_STAGE === 'test' ? {} : undefined;
    const score = await this.examAttemptService.studentSubmitExam(
      examSessionId,
      account.numberCode!,
      dto.answers,
      timing
    );
    if (timing?.committedAt !== undefined) response.setHeader('X-Exam-Result-Committed-At', timing.committedAt);
    return score;
  }

  @SwaggerDoc({
    summary: 'Enable retake permission',
    bodyType: EnableRetakePermissionDto,
    status: 200
  })
  @Patch('retake-permission')
  @Roles(UserRole.ADMIN, UserRole.TEACHER)
  @ResponseMessage('Cấp quyền thi lại thành công')
  async enableRetakePermission(@Body() dto: EnableRetakePermissionDto, @User() account: IAccountRequest) {
    await this.assertSupervisor(dto.examSessionId, account);
    return this.examAttemptService.enableRetakePermission(dto);
  }

  @SwaggerDoc({
    summary: 'Report fraud event',
    bodyType: ReportFraudDto,
    status: 200
  })
  @Post(':examAttemptId/frauds')
  @ResponseMessage('Ghi nhận gian lận thành công')
  async reportFraud(
    @Param('examAttemptId') examAttemptId: string,
    @Body() dto: ReportFraudDto,
    @User() account: IAccountRequest
  ) {
    await this.assertOwnAttempt(examAttemptId, account, true);
    return this.examAttemptService.reportFraud(
      examAttemptId,
      dto.fraudType,
      dto.occurredAt ? new Date(dto.occurredAt) : undefined
    );
  }

  @Post(':examAttemptId/heartbeat')
  @HttpCode(200)
  async heartbeat(
    @Param('examAttemptId') examAttemptId: string,
    @Req() req: Request,
    @User() account: IAccountRequest
  ) {
    await this.assertOwnAttempt(examAttemptId, account);
    return this.examAttemptService.heartbeat(examAttemptId, req);
  }

  @SwaggerDoc({
    summary: 'Verify face periodically during exam',
    description:
      'Periodically verify the student face during an ongoing exam. Requires the exam session to be in progress and the student to be in the registration list.',
    status: 200
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['face', 'examAttemptId', 'occurredAt'],
      properties: {
        face: {
          type: 'string',
          format: 'binary',
          description: 'Ảnh khuôn mặt (jpg/jpeg/png/webp, tối đa 5MB)'
        },
        examAttemptId: {
          type: 'string',
          format: 'uuid',
          description: 'Exam attempt ID',
          example: '550e8400-e29b-41d4-a716-446655440000'
        },
        fraudType: {
          type: 'string',
          enum: Object.values(FraudType),
          description: 'Fraud type (optional)',
          example: 'TAB_SWITCHING'
        },
        occurredAt: {
          type: 'string',
          format: 'date-time',
          description: 'Occurred time',
          example: '2026-03-14T01:30:00.000Z'
        }
      }
    }
  })
  @ImageUploadInterceptor('face')
  @Post('exam-sessions/verify-face')
  @ResponseMessage('Xác thực khuôn mặt thành công')
  async verifyFacePeriodically(
    @Body() dto: VerifyFacePeriodicallyDto,
    @User() account: IAccountRequest,
    @UploadedFile() file: Express.Multer.File
  ) {
    await this.assertOwnAttempt(dto.examAttemptId, account);
    return this.examAttemptService.verifyFacePeriodically(
      file,
      { accountId: account.accountId, numberCode: account.numberCode! },
      dto
    );
  }
}
