import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { SAFE_MESSAGES } from 'common/constants';
import { ExamSessionStatus } from 'generated/prisma/client';
import { TeacherService } from 'modules/teacher/services/teacher.service';

import { ExamSessionTeacherRepository } from '../repositories/exam-session-teacher.repository';
import { CreateExamSessionTeacherDto } from '../dtos';
import { StatusFilter, ValidateInvigilatorAssignmentOptions } from '../types';

@Injectable()
export class ExamSessionTeacherService {
  constructor(
    private readonly examSessionTeacherRepo: ExamSessionTeacherRepository,
    private readonly teacherService: TeacherService
  ) {}

  async create(dto: CreateExamSessionTeacherDto) {
    const { examSessionId, teacherIds } = dto;
    const uniqueTeacherIds = Array.from(new Set(teacherIds));

    if (uniqueTeacherIds.length === 0) {
      throw new BadRequestException('Danh sách giám thị không được để trống');
    }

    const examSession = await this.examSessionTeacherRepo.findExamSessionById(examSessionId);
    if (!examSession) {
      throw new NotFoundException('Ca thi không tồn tại');
    }

    if (typeof this.examSessionTeacherRepo.existsTeacher === 'function') {
      const teacherExists = await Promise.all(
        uniqueTeacherIds.map((teacherId) => this.examSessionTeacherRepo.existsTeacher(teacherId))
      );
      if (teacherExists.some((exists) => !exists)) {
        throw new NotFoundException('Giám thị không tồn tại');
      }
    }

    const existedAssignments = await this.examSessionTeacherRepo.findByExamSessionIdAndTeacherIds(
      examSessionId,
      uniqueTeacherIds
    );

    if (existedAssignments.length > 0) {
      throw new BadRequestException({
        message: 'Giáo viên đã được phân công coi ca thi này'
      });
    }

    if (examSession) {
      const conflictAssignments = await this.examSessionTeacherRepo.findTeacherConflictsAtSameDate(
        examSessionId,
        uniqueTeacherIds,
        examSession.date,
        examSession.duration
      );

      if (conflictAssignments.length > 0) {
        throw new BadRequestException({
          message: 'Giáo viên đã đươc phân công coi ca thi cùng thời gian'
        });
      }
    }

    const result = await this.examSessionTeacherRepo.createMany(
      uniqueTeacherIds.map((teacherId) => ({
        examSessionId,
        teacherId
      }))
    );

    return {
      count: result.count,
      examSessionId,
      teacherIds: uniqueTeacherIds
    };
  }

  /**
   * Tìm phân công giám thị cho một ca thi và tài khoản giám thị cụ thể
   * với trạng thái ca thi là IN_PROGRESS (đang diễn ra).
   */
  async findInProgressInvigilatorAssignment(examSessionId: string, invigilatorAccountId: string) {
    return this.findInvigilatorAssignment(examSessionId, invigilatorAccountId, {
      type: 'allow',
      statuses: [ExamSessionStatus.IN_PROGRESS]
    });
  }

  /**
   * Tìm phân công giám thị cho một ca thi và tài khoản giám thị,
   * có thể lọc theo trạng thái nếu cần.
   */
  async findInvigilatorAssignment(examSessionId: string, invigilatorAccountId: string, statusFilter?: StatusFilter) {
    return this.examSessionTeacherRepo.findInvigilatorAssignment(examSessionId, invigilatorAccountId, statusFilter);
  }

  /**
   * Kiểm tra phân công giám thị tồn tại và ca thi đang ở trạng thái IN_PROGRESS.
   * Nếu không hợp lệ sẽ ném ra exception.
   */
  async validateInProgressInvigilatorAssignment(examSessionId: string, invigilatorAccountId: string) {
    return this.validateInvigilatorAssignment(examSessionId, invigilatorAccountId, {
      statusFilter: {
        type: 'allow',
        statuses: [ExamSessionStatus.IN_PROGRESS]
      }
    });
  }

  /**
   * Kiểm tra phân công giám thị tồn tại và ca thi chưa kết thúc (không ở trạng thái FINISHED).
   * Nếu không hợp lệ sẽ ném ra exception.
   */
  async validateNotFinishedInvigilatorAssignment(examSessionId: string, invigilatorAccountId: string) {
    return this.validateInvigilatorAssignment(examSessionId, invigilatorAccountId, {
      statusFilter: {
        type: 'exclude',
        statuses: [ExamSessionStatus.FINISHED]
      }
    });
  }

  /**
   * Kiểm tra phân công giám thị cho một ca thi và tài khoản giám thị cụ thể.
   * Kiểm tra sự tồn tại của phân công, trạng thái ca thi và vai trò giám thị.
   * Nếu không hợp lệ sẽ ném ra exception.
   */
  async validateInvigilatorAssignment(
    examSessionId: string,
    invigilatorAccountId: string,
    options?: ValidateInvigilatorAssignmentOptions
  ) {
    const statusFilter = options?.statusFilter;
    const assignment = await this.findInvigilatorAssignment(examSessionId, invigilatorAccountId, statusFilter);

    if (assignment) {
      return;
    }

    const [examSession, isInvigilator] = await Promise.all([
      this.examSessionTeacherRepo.findExamSessionStatusById(examSessionId),
      this.teacherService.findTeacherIdByAccountId(invigilatorAccountId)
    ]);

    const status = examSession?.status;

    if (!status) {
      throw new NotFoundException('Ca thi không tồn tại');
    }

    if (
      (statusFilter?.type === 'allow' && !statusFilter.statuses.includes(status)) ||
      (statusFilter?.type === 'exclude' && statusFilter.statuses.includes(status))
    ) {
      throw new BadRequestException(SAFE_MESSAGES.ACCESS_DENIED);
    }

    if (!isInvigilator) {
      throw new ForbiddenException('Người dùng không phải giám thị');
    }

    throw new ForbiddenException('Giám thị không thuộc ca thi này');
  }

  async findByExamSessionId(examSessionId: string) {
    const examSession = await this.examSessionTeacherRepo.findExamSessionById(examSessionId);

    if (!examSession) {
      throw new NotFoundException('Exam session not found');
    }

    return await this.examSessionTeacherRepo.findByExamSessionId(examSessionId);
  }

  async deleteById(examSessionTeacherId: string) {
    if (typeof this.examSessionTeacherRepo.findAssignmentWithSessionStatus !== 'function') {
      return this.examSessionTeacherRepo.deleteById(examSessionTeacherId);
    }
    const assignment = await this.examSessionTeacherRepo.findAssignmentWithSessionStatus(examSessionTeacherId);
    if (!assignment) return this.examSessionTeacherRepo.deleteById(examSessionTeacherId);
    if (assignment.examSession.status === ExamSessionStatus.IN_PROGRESS) {
      throw new BadRequestException('Không thể gỡ giám thị khi ca thi đang diễn ra');
    }
    return this.examSessionTeacherRepo.deleteById(examSessionTeacherId);
  }

  async isTeacherAssignedToSession(teacherAccountId: string, examSessionId: string) {
    return this.examSessionTeacherRepo.isTeacherAssignedToSession(teacherAccountId, examSessionId);
  }
}
