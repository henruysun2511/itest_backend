import { SwaggerDoc } from 'common/swagger';
import { Body, Controller, Delete, ForbiddenException, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ResponseMessage, Roles, User } from 'common/decorators';
import { ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { SortOrder, UserRole } from 'common/enums';
import { ExamRegistrationStatusType } from 'generated/prisma/enums';
import { IAccountRequest } from 'shared/interfaces';
import { ExamSessionTeacherService } from 'modules/exam-session-teacher/services/exam-session-teacher.service';

import { ExamRegistrationService } from '../services/exam-registration.service';
import { AccessStateDto, CreateExamRegistrationDto, ExamRegistrationSearchDto, StudentAccessStateDto } from '../dtos';

@ApiBearerAuth()
@Controller('exam-registrations')
@Roles(UserRole.ADMIN, UserRole.TEACHER)
export class ExamRegistrationController {
  constructor(
    private readonly examRegistrationService: ExamRegistrationService,
    private readonly examSessionTeacherService: ExamSessionTeacherService
  ) {}

  private async assertSessionAccess(examSessionId: string, account: IAccountRequest) {
    if (account?.roleName === UserRole.ADMIN) return;
    if (
      account?.roleName === UserRole.TEACHER &&
      (await this.examSessionTeacherService.isTeacherAssignedToSession(account.accountId, examSessionId))
    )
      return;
    throw new ForbiddenException('Không có quyền quản lý đăng ký của ca thi');
  }

  @SwaggerDoc({
    summary: 'Get Exam Registrations',
    description:
      'Retrieve exam registrations with pagination, search by candidateNumber/fullName/studentCode, and filter by status. Sorted by fullName.',
    status: 200
  })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 10 })
  @ApiQuery({ name: 'search', required: false, type: String, example: 'Nguyen' })
  @ApiQuery({
    name: 'sortOrder',
    required: false,
    enum: SortOrder,
    description: 'Sort order (desc or asc).',
    example: SortOrder.ASC
  })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: ExamRegistrationStatusType,
    description: 'Filter by registration status.'
  })
  @Get(':examSessionId')
  @ResponseMessage('Lấy danh sách đăng ký thi thành công')
  async getAll(
    @Param('examSessionId') examSessionId: string,
    @Query() query: ExamRegistrationSearchDto,
    @User() account: IAccountRequest
  ) {
    await this.assertSessionAccess(examSessionId, account);
    return this.examRegistrationService.findAll(examSessionId, query);
  }

  @SwaggerDoc({
    summary: 'Create Exam List',
    bodyType: CreateExamRegistrationDto,
    isArray: true
  })
  @Post(':examSessionId')
  @ResponseMessage('Thêm danh sách thí sinh thi thành công')
  async create(
    @Param('examSessionId') examSessionId: string,
    @Body() dto: CreateExamRegistrationDto[],
    @User() account: IAccountRequest
  ) {
    await this.assertSessionAccess(examSessionId, account);
    return this.examRegistrationService.createMany(examSessionId, dto);
  }

  @SwaggerDoc({
    summary: 'Set Exam Access State',
    bodyType: AccessStateDto
  })
  @Patch(':examSessionId/state')
  @ResponseMessage('Cập nhật quyền vào thi thành công')
  async setExamAccessState(
    @Param('examSessionId') examSessionId: string,
    @Body() dto: AccessStateDto,
    @User() account: IAccountRequest
  ) {
    await this.assertSessionAccess(examSessionId, account);
    return this.examRegistrationService.setExamAccessState(examSessionId, dto.isAccessGranted);
  }

  @SwaggerDoc({
    summary: 'Set Student Exam Access State',
    bodyType: StudentAccessStateDto
  })
  @Patch(':examSessionId/student/state')
  @ResponseMessage('Cập nhật quyền vào thi thành công')
  async setStudentExamAccessState(
    @Param('examSessionId') examSessionId: string,
    @Body() dto: StudentAccessStateDto,
    @User() account: IAccountRequest
  ) {
    await this.assertSessionAccess(examSessionId, account);
    return this.examRegistrationService.setStudentExamAccessState(examSessionId, dto.studentCode, dto.isAccessGranted);
  }

  @SwaggerDoc({
    summary: 'Soft Delete Student from Exam Session'
  })
  @Delete(':examSessionId/students/:studentId')
  @ResponseMessage('Xóa sinh viên khỏi ca thi thành công')
  async softDeleteStudent(
    @Param('examSessionId') examSessionId: string,
    @Param('studentId') studentId: string,
    @User() account: IAccountRequest
  ) {
    await this.assertSessionAccess(examSessionId, account);
    return this.examRegistrationService.softDeleteStudent(examSessionId, studentId);
  }
}
