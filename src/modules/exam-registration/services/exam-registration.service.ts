import {
  BadRequestException,
  ConflictException,
  forwardRef,
  Inject,
  Injectable,
  NotFoundException
} from '@nestjs/common';
import { ExamSessionService } from 'modules/exam-session/services/exam-session.service';
import { ExamSessionStatus as PrismaExamSessionStatus } from 'generated/prisma/enums';
import { Prisma, ExamRegistrationStatusType } from 'generated/prisma/client';
import { SAFE_MESSAGES } from 'common/constants';
import { paginate } from 'shared/helpers';
import { StudentService } from 'modules/student/services/student.service';

import { ExamRegistrationRepository } from '../repositories/exam-registration.repository';
import { CreateExamRegistrationDto, ExamRegistrationSearchDto } from '../dtos';

@Injectable()
export class ExamRegistrationService {
  constructor(
    private readonly examRegistrationRepo: ExamRegistrationRepository,
    @Inject(forwardRef(() => ExamSessionService))
    private readonly examSessionService: ExamSessionService,
    private readonly studentService: StudentService
  ) {}

  async createMany(examSessionId: string, examRegistrationDto: CreateExamRegistrationDto[]) {
    await this.examSessionService.ensureExamSessionValid(examSessionId, PrismaExamSessionStatus.NOT_STARTED);

    // Validate the complete batch before inserting any rows so a bad row cannot
    // leave a partially registered list behind.
    const seen = new Set<string>();
    for (const item of examRegistrationDto) {
      const studentCode = item.studentCode?.trim();
      if (!studentCode) throw new BadRequestException('studentCode không được để trống');
      if (!item.fullName?.trim()) throw new BadRequestException('fullName / họ tên không được để trống');
      if (!item.candidateNumber?.trim()) throw new BadRequestException('candidateNumber không được để trống');
      if (item.dateOfBirth && !this.isValidDateOfBirth(item.dateOfBirth)) {
        throw new BadRequestException('dateOfBirth / ngày sinh không hợp lệ');
      }

      const normalizedCode = studentCode.toLocaleLowerCase();
      if (seen.has(normalizedCode)) {
        throw new ConflictException(`Dữ liệu đã tồn tại: ${studentCode}`);
      }
      seen.add(normalizedCode);
    }

    const requestedCodes = examRegistrationDto.map((item) => item.studentCode.trim());
    const existingStudents = await this.studentService.getExistingStudentCodes(requestedCodes);
    const existingCodes = new Set(existingStudents.map((student) => student.studentCode.toLocaleLowerCase()));
    const unknownCode = requestedCodes.find((code) => !existingCodes.has(code.toLocaleLowerCase()));
    if (unknownCode) {
      throw new BadRequestException(`studentCode không tồn tại: ${unknownCode}`);
    }

    const alreadyRegistered = this.examRegistrationRepo.findManyByExamSessionIdAndStudentCodes
      ? await this.examRegistrationRepo.findManyByExamSessionIdAndStudentCodes(examSessionId, requestedCodes)
      : [];
    if (alreadyRegistered.length > 0) {
      throw new ConflictException(`Dữ liệu đã tồn tại: ${alreadyRegistered[0].studentCode}`);
    }

    return await this.examRegistrationRepo.createMany(examSessionId, examRegistrationDto);
  }

  private isValidDateOfBirth(value?: string | null): boolean {
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  }

  async existsInProgressExamSessionByStudentCode(examSessionId: string, studentCode: string) {
    return await this.examRegistrationRepo.existsInProgressExamSessionByStudentCode(examSessionId, studentCode);
  }

  async findByStudentCodeAndExamSessionId(examSessionId: string, studentCode: string) {
    return await this.examRegistrationRepo.findByStudentCodeAndExamSessionId(examSessionId, studentCode);
  }

  async findManyByExamSessionIdAndStudentCodes(examSessionId: string, studentCodes: string[]) {
    return await this.examRegistrationRepo.findManyByExamSessionIdAndStudentCodes(examSessionId, studentCodes);
  }

  async findInProgressExamSessionByStudentCode(examSessionId: string, studentCode: string) {
    return await this.examRegistrationRepo.findInProgressExamSessionByStudentCode(examSessionId, studentCode);
  }

  async findRegisteredInExamSessionByStudentCode(examSessionId: string, studentCode: string) {
    return await this.examRegistrationRepo.findRegisteredInExamSessionByStudentCode(examSessionId, studentCode);
  }

  async updateByStudentCodeAndExamSessionId(
    examSessionId: string,
    studentCode: string,
    data: Prisma.ExamRegistrationUpdateInput
  ) {
    return await this.examRegistrationRepo.updateByStudentCodeAndExamSessionId(examSessionId, studentCode, data);
  }

  async setStudentExamAccessState(examSessionId: string, studentCode: string, isAccessGranted: boolean) {
    await this.ensureRegistrationExists(examSessionId, studentCode);
    if (isAccessGranted === true) {
      return this.unlockStudentExamAccessState(examSessionId, studentCode);
    }

    return this.lockStudentExamAccessState(examSessionId, studentCode);
  }

  async lockStudentExamAccessState(examSessionId: string, studentCode: string) {
    return this.updateByStudentCodeAndExamSessionId(examSessionId, studentCode, { isAccessGranted: false });
  }

  async unlockStudentExamAccessState(examSessionId: string, studentCode: string) {
    return this.updateByStudentCodeAndExamSessionId(examSessionId, studentCode, { isAccessGranted: true });
  }

  async setExamAccessState(examSessionId: string, isAccessGranted: boolean) {
    await this.ensureExamSessionExists(examSessionId);
    if (isAccessGranted === true) {
      return await this.unlockExamAccess(examSessionId);
    }

    return await this.lockExamAccess(examSessionId);
  }

  async lockExamAccess(examSessionId: string) {
    return await this.examRegistrationRepo.updateByExamSessionId(
      examSessionId,
      {
        isAccessGranted: false
      },
      ExamRegistrationStatusType.REGISTERED
    );
  }

  async unlockExamAccess(examSessionId: string) {
    return await this.examRegistrationRepo.updateByExamSessionId(
      examSessionId,
      {
        isAccessGranted: true
      },
      ExamRegistrationStatusType.REGISTERED
    );
  }

  async softDeleteStudent(examSessionId: string, studentCode: string) {
    const registration = await this.findByStudentCodeAndExamSessionId(examSessionId, studentCode);
    if (!registration) {
      throw new NotFoundException(SAFE_MESSAGES.NOT_FOUND);
    }

    const registrationWithAttempt = registration as typeof registration & { examAttempt?: { status: string } };
    const attempt =
      registrationWithAttempt.examAttempt ??
      (this.examRegistrationRepo.findExamAttemptByStudentCodeAndSessionId
        ? await this.examRegistrationRepo.findExamAttemptByStudentCodeAndSessionId(examSessionId, studentCode)
        : null);
    if (attempt) {
      throw new BadRequestException('Không thể hủy đăng ký sau khi thí sinh đã bắt đầu làm bài');
    }

    return await this.updateByStudentCodeAndExamSessionId(examSessionId, studentCode, {
      status: ExamRegistrationStatusType.CANCELLED
    });
  }

  async findAll(examSessionId: string, query: ExamRegistrationSearchDto) {
    await this.ensureExamSessionExists(examSessionId);
    const [raw, total] = await Promise.all([
      this.examRegistrationRepo.findManyWithSearch(examSessionId, query),
      this.examRegistrationRepo.countWithSearch(examSessionId, query)
    ]);

    const normalizeStudentCode = (code?: string | null) => (code ?? '').trim().toLowerCase();

    const studentMap = new Map<string, string>(
      (await this.studentService.getExistingStudentCodes(raw.map((item) => item.studentCode))).map(
        (item): [string, string] => [normalizeStudentCode(item.studentCode), item.studentId]
      )
    );

    const data = raw.map((registration) => ({
      registrationId: registration.registrationId,
      candidateNumber: registration.candidateNumber,
      studentCode: registration.studentCode,
      fullName: registration.fullName,
      status: registration.status,
      isAccessGranted: registration.isAccessGranted,
      studentId: studentMap.get(normalizeStudentCode(registration.studentCode)) ?? null
    }));

    return paginate(data, total, query);
  }

  private async ensureExamSessionExists(examSessionId: string) {
    if (typeof this.examSessionService.findById !== 'function') return undefined;
    const session = await this.examSessionService.findById(examSessionId);
    if (session === null) throw new NotFoundException('Ca thi không tồn tại');
    return session;
  }

  private async ensureRegistrationExists(examSessionId: string, studentCode: string) {
    await this.ensureExamSessionExists(examSessionId);
    const registration = await this.examRegistrationRepo.findByStudentCodeAndExamSessionId(
      examSessionId,
      studentCode.trim()
    );
    if (registration === null) throw new NotFoundException('Thí sinh không có trong ca thi');
  }

  async findFullNameByStudentCodeAndSessionId(studentCode: string, examSessionId: string) {
    return this.examRegistrationRepo.findFullNameByStudentCodeAndSessionId(studentCode, examSessionId);
  }
}
