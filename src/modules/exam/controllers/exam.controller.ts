import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { ResponseMessage, Roles, User } from 'common/decorators';
import { UserRole } from 'common/enums';
import { IAccountRequest } from 'shared/interfaces';
import { SwaggerDoc } from 'common/swagger';
import { TrimInterceptor } from 'common/interceptors';
import { SortOrder } from 'common/enums';
import { ExamSortBy } from 'common/enums/sort-by.enum';

import { ExamService } from '../services/exam.service';
import { CreateExamDto, ExamSearchDto, UpdateStatusDto } from '../dtos';

@ApiBearerAuth()
@Controller('exams')
export class ExamController {
  constructor(private readonly examService: ExamService) {}

  @SwaggerDoc({
    summary: 'Get Exams by ExamSet ID',
    description: 'Retrieve all exams belonging to a specific exam set with pagination, sorting, and optional search.',
    status: 200
  })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 10 })
  @ApiQuery({ name: 'search', required: false, type: String, example: 'Đề 1' })
  @ApiQuery({
    name: 'sortOrder',
    required: false,
    enum: SortOrder,
    description: 'Sort order (desc or asc). Also accepts legacy values: 0 = desc, 1 = asc.',
    example: SortOrder.DESC
  })
  @ApiQuery({
    name: 'sortBy',
    required: false,
    enum: ExamSortBy,
    description: 'Sort field for exams.'
  })
  @Get('exam-set/:examSetId')
  @Roles(UserRole.ADMIN, UserRole.TEACHER)
  @ResponseMessage('Lấy danh sách đề thi theo bộ đề thành công')
  async findByExamSetId(@Param('examSetId', ParseUUIDPipe) examSetId: string, @Query() query: ExamSearchDto) {
    return this.examService.findByExamSetIdWithPagination(examSetId, query);
  }

  @SwaggerDoc({
    summary: 'Get Exam Detail',
    description: 'Get exam detail with ordered questions',
    status: 200
  })
  @Get(':examId/detail')
  @ResponseMessage('Lấy chi tiết đề thi thành công')
  async getExamDetail(@Param('examId') examId: string, @User() account: IAccountRequest) {
    return this.examService.getDetailForAccount(examId, account);
  }

  @SwaggerDoc({
    summary: 'Get Exam PDF URL',
    description: 'Get the PDF URL for viewing a specific exam',
    status: 200
  })
  @Get(':examId/pdf')
  @Roles(UserRole.ADMIN, UserRole.TEACHER)
  @ResponseMessage('Lấy URL PDF đề thi thành công')
  async getExamPdf(@Param('examId') examId: string) {
    return this.examService.getPdfUrl(examId);
  }

  @SwaggerDoc({
    summary: 'Create Exam',
    bodyType: CreateExamDto,
    status: 201
  })
  @Post('')
  @Roles(UserRole.ADMIN, UserRole.TEACHER)
  @UseInterceptors(new TrimInterceptor())
  @ResponseMessage('Tạo đề thi thành công')
  async create(@User() account: IAccountRequest, @Body() dto: CreateExamDto) {
    return this.examService.create(dto, account.accountId);
  }

  @SwaggerDoc({
    summary: 'Approve Exam',
    bodyType: UpdateStatusDto,
    status: 200
  })
  @Patch(':examId')
  @Roles(UserRole.ADMIN)
  @ResponseMessage('Duyệt đề thành công')
  async approveExam(@Param('examId') examId: string, @Body() dto: UpdateStatusDto) {
    return this.examService.updateStatus(examId, dto);
  }

  @Get('exam-content')
  async getExamContent(@Body() dto: { examAttemptId: string; examId: string }, @User() account: IAccountRequest) {
    return this.examService.getExamContentForAccount(dto?.examAttemptId, dto?.examId, account);
  }
}
