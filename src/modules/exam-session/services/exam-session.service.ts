import { randomUUID } from 'crypto';

import {
  BadRequestException,
  ConflictException,
  forwardRef,
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException
} from '@nestjs/common';
import { AppConfig, SAFE_MESSAGES } from 'common/constants';
import {
  ExamAttemptStatus,
  ExamRegistrationStatusType,
  FaceVerificationResult,
  Prisma,
  ExamSessionStatus as PrismaExamSessionStatus
} from 'generated/prisma/client';
import { CustomLogger } from 'logger/logger.service';
import { ExamAttemptService } from 'modules/exam-attempt/services/exam-attempt.service';
import { ExamDraftService } from 'modules/exam-draft/services/exam-draft.service';
import { ExamRegistrationService } from 'modules/exam-registration/services/exam-registration.service';
import { ExamService } from 'modules/exam/services/exam.service';
import { FaceVerificationService } from 'modules/face-verification/services/face-verification.service';
import { PrismaService } from 'modules/prisma/prisma.service';
import { ProfileService } from 'modules/profile/services/profile.service';
import { QuestionAnswerWithQuestion } from 'modules/question-answer/repositories/question-answer.repository';
import { QuestionAnswerService } from 'modules/question-answer/services/question-answer.service';
import { RedisService } from 'modules/redis/redis.service';
import { StudentService } from 'modules/student/services/student.service';
import { TeacherService } from 'modules/teacher/services/teacher.service';
import pLimit from 'p-limit';
import { ExamShuffleHelper, paginate } from 'shared/helpers';

import {
  CreateExamSessionDto,
  ExamSessionCompactSearchDto,
  ExamSessionSearchDto,
  JoinExamSessionContextDto,
  TeacherExamSessionSearchDto
} from '../dtos';
import { ChangeExamSessionStatusDto } from '../dtos/change-status.dto';
import { ExamSessionRepository } from '../repositories/exam-session.repository';

import { ExamSessionSseService } from './exam-session-sse.service';

@Injectable()
export class ExamSessionService {
  constructor(
    private readonly examSessionRepo: ExamSessionRepository,
    @Inject(forwardRef(() => QuestionAnswerService))
    private readonly questionAnswerService: QuestionAnswerService,
    @Inject(forwardRef(() => ExamService))
    private readonly examService: ExamService,
    @Inject(forwardRef(() => ExamRegistrationService))
    private readonly examRegistrationservice: ExamRegistrationService,
    private readonly examDraftService: ExamDraftService,
    private readonly redisService: RedisService,
    private readonly sseService: ExamSessionSseService,
    @Inject(forwardRef(() => ExamAttemptService))
    private readonly examAttemptService: ExamAttemptService,
    private readonly prisma: PrismaService,
    private readonly profileService: ProfileService,
    private readonly faceVerificationService: FaceVerificationService,
    private readonly studentService: StudentService,
    private readonly teacherService: TeacherService,
    private readonly logger: CustomLogger
  ) {
    this.logger.setContext(ExamSessionService.name);
  }

  async findAll(query: ExamSessionSearchDto) {
    const [data, total] = await Promise.all([this.examSessionRepo.findMany(query), this.examSessionRepo.count(query)]);

    return paginate(data, total, query);
  }

  async searchCompact(query: ExamSessionCompactSearchDto) {
    const [data, total] = await Promise.all([
      this.examSessionRepo.findManyCompact(query),
      this.examSessionRepo.countCompact(query)
    ]);

    return paginate(data, total, query);
  }

  async findById(examSessionId: string) {
    return this.examSessionRepo.findById(examSessionId);
  }

  async findDetailSummaryById(examSessionId: string) {
    const examSession = await this.examSessionRepo.findDetailSummaryById(examSessionId);

    if (!examSession) {
      throw new NotFoundException(SAFE_MESSAGES.NOT_FOUND);
    }

    return {
      examSessionId: examSession.examSessionId,
      examSessionCode: examSession.examSessionCode,
      date: examSession.date,
      room: examSession.room,
      duration: examSession.duration,
      status: examSession.status,
      isLocked: examSession.isLocked,
      isCameraRequired: examSession.isCameraRequired,
      teacherNames: examSession.examSessionTeachers
        .map((item) => item.teacher.account?.profile?.fullName)
        .filter((fullName): fullName is string => Boolean(fullName))
    };
  }

  async findDetailWithStudent(examSessionId: string, studentId: string, studentCode: string) {
    return this.examSessionRepo.findDetailWithStudent(examSessionId, studentId, studentCode);
  }

  async findStatusById(examSessionId: string) {
    return this.examSessionRepo.findStatusById(examSessionId);
  }

  async findMySessions(user: { roleName: string; numberCode: string }, query: ExamSessionSearchDto) {
    const { roleName, numberCode } = user;
    if (!numberCode) {
      throw new BadRequestException('Không tìm thấy mã định danh trong phiên đăng nhập');
    }

    if (roleName === AppConfig.ROLE.STUDENT) {
      const studentCode = await this.studentService.getStudentCodeByStudentId(numberCode);
      if (!studentCode) {
        throw new BadRequestException('Không tìm thấy studentCode tương ứng với mã định danh');
      }

      const [data, total] = await Promise.all([
        this.examSessionRepo.findManyByStudentCode(studentCode, numberCode, query),
        this.examSessionRepo.countByStudentCode(studentCode, query)
      ]);

      return paginate(data, total, query);
    }

    if (roleName === AppConfig.ROLE.TEACHER) {
      const [data, total] = await Promise.all([
        this.examSessionRepo.findManyByTeacherId(numberCode, query),
        this.examSessionRepo.countByTeacherId(numberCode, query)
      ]);

      return paginate(data, total, query);
    }
  }

  async findTeacherSessions(user: { accountId: string; numberCode?: string }, query: TeacherExamSessionSearchDto) {
    const resolvedTeacherId = (await this.teacherService.getIdByAccountId(user.accountId)) ?? user.numberCode;

    if (!resolvedTeacherId) {
      throw new BadRequestException('Không tìm thấy mã giảng viên trong phiên đăng nhập');
    }

    const [data, total] = await Promise.all([
      this.examSessionRepo.findManyByTeacherId(resolvedTeacherId, query),
      this.examSessionRepo.countByTeacherId(resolvedTeacherId, query)
    ]);

    return paginate(data, total, query);
  }

  async create(examSessionDto: CreateExamSessionDto, createdBy: string) {
    const examSetId = examSessionDto.examSetId;
    if (new Date(examSessionDto.date).getTime() < Date.now()) {
      throw new BadRequestException('Thời gian ca thi không được ở trong quá khứ');
    }
    const exams = await this.examService.getExamsByExamSetId(examSetId);
    if (exams && exams.length === 0) throw new BadRequestException('Bộ đề chưa có đề nào');

    const ttlSeconds = this.calculateCacheTTL(examSessionDto.date, examSessionDto.duration);

    // ✅ 1 query duy nhất cho tất cả exams
    const examIds = exams.map((exam) => exam.examId);
    const allQuestionAnswers = await this.questionAnswerService.getAnswersByExamIds(examIds);

    // Group theo examId
    const questionAnswersByExamId = new Map<string, QuestionAnswerWithQuestion[]>();
    for (const qa of allQuestionAnswers) {
      const existing = questionAnswersByExamId.get(qa.examId) ?? [];
      existing.push(qa);
      questionAnswersByExamId.set(qa.examId, existing);
    }

    // Set cache song song thay vì tuần tự
    await Promise.all(
      exams.map(async (exam) => {
        const questionAnswers = questionAnswersByExamId.get(exam.examId) ?? [];

        if (questionAnswers.length === 0 || ttlSeconds <= 0) return;

        const answersKey = `exam:${exam.examId}:answers`;

        const currentTtl = await this.redisService.getTtl(answersKey);
        const finalTtl = currentTtl > 0 ? Math.max(currentTtl, ttlSeconds) : ttlSeconds;

        await this.redisService.set(answersKey, questionAnswers, finalTtl);
      })
    );

    const { teacherIds, ...examSessionData } = examSessionDto;
    const uniqueTeacherIds = Array.isArray(teacherIds) ? Array.from(new Set(teacherIds)) : [];

    if (uniqueTeacherIds.length > 0) {
      const start = new Date(examSessionData.date);
      const end = new Date(start.getTime() + examSessionData.duration * 60_000);
      const existingAssignments = await this.prisma.examSessionTeacher.findMany({
        where: {
          teacherId: { in: uniqueTeacherIds },
          examSession: { date: { gte: new Date(start.getTime() - 24 * 60 * 60_000), lte: end } }
        },
        select: { teacherId: true, examSession: { select: { date: true, duration: true } } }
      });
      const overlap = existingAssignments.find(({ examSession }) => {
        const existingStart = examSession.date.getTime();
        const existingEnd = existingStart + examSession.duration * 60_000;
        return existingStart < end.getTime() && start.getTime() < existingEnd;
      });
      if (overlap) throw new BadRequestException('Giáo viên đã được phân công coi ca thi cùng thời gian');
    }

    return await this.prisma.$transaction(async (tx) => {
      const examSession = await tx.examSession.create({
        data: {
          ...examSessionData,
          createdBy
        }
      });

      if (uniqueTeacherIds.length > 0) {
        await tx.examSessionTeacher.createMany({
          data: uniqueTeacherIds.map((teacherId) => ({
            examSessionId: examSession.examSessionId,
            teacherId
          }))
        });
      }

      return examSession;
    });
  }

  async createMany(examSessionDto: CreateExamSessionDto[], createdBy: string) {
    if (!examSessionDto || examSessionDto.length === 0) {
      throw new BadRequestException('Danh sách ca thi không được để trống');
    }

    /**
     * Ví dụ input examSessionDto:
     * [
     *   { examSetId: 'set-A', date: '2026-03-03T07:00:00.000Z', duration: 60, ... },
     *   { examSetId: 'set-A', date: '2026-03-03T09:00:00.000Z', duration: 90, ... },
     *   { examSetId: 'set-B', date: '2026-03-04T07:00:00.000Z', duration: 60, ... }
     * ]
     *
     * groupedByExamSet sau reduce:
     * Map {
     *   'set-A' => [dto1, dto2],
     *   'set-B' => [dto3]
     * }
     */

    const groupedByExamSet = examSessionDto.reduce((map, item) => {
      const list = map.get(item.examSetId) ?? [];
      list.push(item);
      map.set(item.examSetId, list);
      return map;
    }, new Map<string, CreateExamSessionDto[]>());

    // examSetIds: ['set-A', 'set-B']
    const examSetIds = Array.from(groupedByExamSet.keys());

    // 2. Lấy ra danh sách exam

    const exams = await this.examService.getExamsByExamSetIds(examSetIds);
    const examsBySet = examSetIds.map((id) => exams.filter((e) => e.examSetId === id));

    // 3. Validate và thu thập examIds cần cache
    const examIdToTtl = new Map<string, number>();

    for (let i = 0; i < examSetIds.length; i++) {
      const examSetId = examSetIds[i];
      const exams = examsBySet[i];

      if (!exams?.length) {
        throw new BadRequestException(`Bộ đề ${examSetId} chưa có đề nào`);
      }

      const items = groupedByExamSet.get(examSetId)!;
      const maxTtl = Math.max(...items.map((item) => this.calculateCacheTTL(item.date, item.duration)), 0);

      if (maxTtl > 0) {
        for (const exam of exams) {
          // Lấy TTL lớn nhất nếu cùng examId xuất hiện ở nhiều set
          const currentTtl = examIdToTtl.get(exam.examId) ?? 0;
          examIdToTtl.set(exam.examId, Math.max(currentTtl, maxTtl));
        }
      }
    }

    // 4. Lấy ra answers và set Redis
    if (examIdToTtl.size > 0) {
      const examIds = Array.from(examIdToTtl.keys());

      // ✅ 1 query DB lấy tất cả
      const allAnswers = await this.questionAnswerService.getAnswersByExamIds(examIds);

      // Group theo examId
      /**
       * Ví dụ allAnswers:
       * [
       *   { examId: 'exam-1', question: { questionNumber: 1, partIndex: 1 }, ... },
       *   { examId: 'exam-1', question: { questionNumber: 2, partIndex: 1 }, ... },
       *   { examId: 'exam-2', question: { questionNumber: 1, partIndex: 1 }, ... }
       * ]
       *
       * answersByExamId sau reduce:
       * {
       *   'exam-1': [answer1, answer2],
       *   'exam-2': [answer3]
       * }
       */
      const answersByExamId = allAnswers.reduce(
        (acc, answer) => {
          acc[answer.examId] = [...(acc[answer.examId] || []), answer];
          return acc;
        },
        {} as Record<string, typeof allAnswers>
      );

      await Promise.all(
        examIds.map(async (examId) => {
          const answers = answersByExamId[examId];
          if (answers?.length) {
            await this.redisService.set(`exam:${examId}:answers`, answers, examIdToTtl.get(examId));
          }
        })
      );
    }
    const preparedSessions = examSessionDto.map((item) => {
      const { teacherIds, ...examSessionData } = item;

      return {
        examSessionId: randomUUID(),
        examSessionData,
        uniqueTeacherIds: Array.isArray(teacherIds) ? Array.from(new Set(teacherIds)) : []
      };
    });

    const examSessionRows = preparedSessions.map(({ examSessionId, examSessionData }) => ({
      examSessionId,
      ...examSessionData,
      createdBy
    }));

    const examSessionTeacherRows = preparedSessions.flatMap(({ examSessionId, uniqueTeacherIds }) =>
      uniqueTeacherIds.map((teacherId) => ({
        examSessionId,
        teacherId
      }))
    );

    const createdCount = await this.prisma.$transaction(async (tx) => {
      const createdSessions = await tx.examSession.createMany({
        data: examSessionRows
      });

      if (examSessionTeacherRows.length > 0) {
        await tx.examSessionTeacher.createMany({
          data: examSessionTeacherRows
        });
      }

      return createdSessions.count;
    });

    return { count: createdCount };
  }

  async changeStatus(examSessionId: string, examSessionDto: ChangeExamSessionStatusDto) {
    const status = examSessionDto.status as unknown as PrismaExamSessionStatus;
    const current = await this.examSessionRepo.findStatusById(examSessionId);
    if (current === PrismaExamSessionStatus.IN_PROGRESS && status === current) {
      this.sseService.notifySessionStatusChanged(examSessionId, status);
      return this.examSessionRepo.findById(examSessionId);
    }
    const allowed: Partial<Record<PrismaExamSessionStatus, PrismaExamSessionStatus[]>> = {
      [PrismaExamSessionStatus.NOT_STARTED]: [PrismaExamSessionStatus.IN_PROGRESS],
      [PrismaExamSessionStatus.IN_PROGRESS]: [PrismaExamSessionStatus.PAUSE],
      // PAUSE can only resume through resumeExamSession so attempts are resumed atomically.
      [PrismaExamSessionStatus.PAUSE]: [],
      [PrismaExamSessionStatus.FINISHED]: []
    };
    if (!current || !allowed[current]?.includes(status)) {
      throw new BadRequestException('Chuyển trạng thái ca thi không hợp lệ');
    }
    const examSession = await this.examSessionRepo.updateById(examSessionId, {
      status
    });

    // Thông báo giám thị thay đổi trạng thái ca thi
    this.sseService.notifySessionStatusChanged(examSessionId, status);

    return examSession;
  }

  /**
   * Tính TTL (Time To Live) phù hợp dựa trên date của exam-session
   * @param examDateIso là thời gian bắt đầu ca thi
   * @param durationMinutes thời gian làm bài thi
   * @returns
   */
  private calculateCacheTTL(examDateIso: string, durationMinutes: number): number {
    const now = new Date();
    const startTime = new Date(examDateIso);
    const endTime = new Date(startTime.getTime() + durationMinutes * 60 * 1000);
    const expireTime = new Date(endTime.getTime() + 2 * 60 * 60 * 1000); // thêm 2 giờ sau khi thi
    const ttlMs = expireTime.getTime() - now.getTime();
    return Math.floor(ttlMs / 1000);
  }

  private async getInProgressExamSessionOrThrow(examSessionId: string) {
    if (!examSessionId) throw new BadRequestException('Mã ca thi không được để trống');
    const examSession = await this.examSessionRepo.findById(examSessionId);
    if (!examSession || (examSession && examSession.status !== PrismaExamSessionStatus.IN_PROGRESS))
      throw new NotFoundException('Phiên thi không tồn tại');

    return examSession;
  }

  private async ensureInProgressExamSessionOrThrow(examSessionId: string): Promise<void> {
    if (!examSessionId) throw new BadRequestException('Mã ca thi không được để trống');
    const examSession = await this.examSessionRepo.findById(examSessionId);
    if (!examSession || (examSession && examSession.status !== PrismaExamSessionStatus.IN_PROGRESS))
      throw new NotFoundException('Phiên thi không tồn tại');
  }

  async closeExamSession(examSessionId: string) {
    await this.ensureInProgressExamSessionOrThrow(examSessionId);

    // 1. Lấy toàn bộ submittable attempts một lần, không query lại trong loop
    const submittableAttempts = await this.examAttemptService.findSubmittableByExamSessionId(examSessionId);

    if (submittableAttempts.length > 0) {
      // 2. Xử lý với concurrency limit
      const limit = pLimit(10);
      const submitResults = await Promise.allSettled(
        submittableAttempts.map((attempt) =>
          limit(() => this.examAttemptService.closeOneAttempt(examSessionId, attempt))
        )
      );

      const failedSubmissions = submitResults.filter((r) => r.status === 'rejected');
      if (failedSubmissions.length > 0) {
        this.logger.error(
          `Failed to close ${failedSubmissions.length}/${submittableAttempts.length} attempt(s)`,
          failedSubmissions.map((r) => (r as PromiseRejectedResult).reason)
        );

        // Quyết định rõ ràng: không close ca thi nếu còn lỗi
        throw new InternalServerErrorException(
          `Không thể đóng ca thi: ${failedSubmissions.length} thí sinh chưa được xử lý`
        );
      }
    }

    await this.examSessionRepo.updateById(examSessionId, { status: PrismaExamSessionStatus.FINISHED });

    // Bắn SSE thông báo phòng thi đã đóng
    this.sseService.notifySessionStatusChanged(examSessionId, PrismaExamSessionStatus.FINISHED);

    // Đóng các kết nối
    this.sseService.closeSession(examSessionId);
    this.sseService.closeAllStudentChannels?.(examSessionId);
  }

  async ensureExamSessionStatus(examSessionId: string, status: PrismaExamSessionStatus) {
    if ((await this.examSessionRepo.findStatusById(examSessionId)) !== status)
      throw new BadRequestException(`Trạng thái ca thi không phải là ${status}`);
  }

  async ensureExamSessionExists(examSessionId: string) {
    if (!(await this.examSessionRepo.existsById(examSessionId))) throw new BadRequestException('Ca thi không tồn tại');
  }

  async ensureExamSessionValid(examSessionId: string, expectedStatus?: PrismaExamSessionStatus) {
    const status = await this.examSessionRepo.findStatusById(examSessionId);

    if (!status) {
      throw new BadRequestException('Ca thi không tồn tại');
    }

    if (expectedStatus !== undefined && status !== expectedStatus) {
      throw new BadRequestException(`Trạng thái ca thi không hợp lệ`);
    }
  }

  async checkInProgressSessionAndStudentRegistration(examSessionId: string, studentCode: string) {
    if (!examSessionId) {
      throw new BadRequestException('Mã ca thi không được để trống');
    }

    if (!studentCode) {
      throw new BadRequestException('Mã sinh viên không được để trống');
    }

    const [examSessionStatus, registration] = await Promise.all([
      this.examSessionRepo.findStatusById(examSessionId),
      this.examRegistrationservice.findByStudentCodeAndExamSessionId(examSessionId, studentCode)
    ]);

    const isExamSessionInProgress = examSessionStatus === PrismaExamSessionStatus.IN_PROGRESS;
    const isStudentInRegistrationList = registration?.status === ExamRegistrationStatusType.REGISTERED;

    return {
      isExamSessionInProgress,
      isStudentInRegistrationList,
      isValid: isExamSessionInProgress && isStudentInRegistrationList
    };
  }

  async joinExamSession(examSessionId: string, context: JoinExamSessionContextDto, file?: Express.Multer.File) {
    const { accountId, numberCode, ip } = context;

    const studentCode = await this.studentService.getStudentCodeByStudentId(numberCode);

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { examSession, studentExamRegistration, examAttempt } = await this.validateAndGetExamSessionData(
      examSessionId,
      numberCode,
      studentCode!
    );

    if (examSession.isLocked && !examAttempt) {
      throw new BadRequestException('Ca thi đã bị khóa');
    }
    if (!examAttempt && !examSession.examDetail) {
      throw new BadRequestException('Bộ đề thi không có đề khả dụng');
    }

    // Nếu yêu cầu xác thực khuôn mặt
    if (examSession.isCameraRequired) {
      if (!file) {
        throw new BadRequestException('Ảnh xác thực khuôn mặt là bắt buộc');
      }
      await this.handleFaceVerification(file, examSessionId, studentCode!, accountId);
    }

    // Kiểm tra xem vào thi lại hay lần đầu vào làm bài thi
    if (!examAttempt) {
      // Lần đầu vào thi
      return this.handleFirstTimeJoin(examSessionId, numberCode, ip, examSession, studentCode!);
    }
    switch (examAttempt.status) {
      case ExamAttemptStatus.IN_PROGRESS:
        throw new ConflictException('Dữ liệu đã tồn tại');
      case ExamAttemptStatus.DISCONNECTED:
        return this.handleResumeExam(
          examSessionId,
          numberCode,
          examAttempt.examId,
          examAttempt.examAttemptId,
          examAttempt.examCode,
          ip,
          examSession,
          studentCode!
        );
      default:
        this.logger.warn(
          `joinExamSession: invalid status ${examAttempt.status} 
     — examSessionId: ${examSessionId}, studentCode: ${studentCode}`
        );
        throw new BadRequestException('Bạn không thể vào ca thi này');
    }
  }

  private async validateAndGetExamSessionData(examSessionId: string, studentId: string, studentCode: string) {
    // ✅ Single query với relations
    const examSession = await this.examSessionRepo.findDetailWithStudent(examSessionId, studentId, studentCode);

    if (!examSession || (examSession && examSession.status !== PrismaExamSessionStatus.IN_PROGRESS)) {
      throw new NotFoundException(SAFE_MESSAGES.ACCESS_DENIED);
    }

    const studentExamRegistration = examSession.examRegistrations?.find(
      (list) =>
        list.studentCode?.toLowerCase() === studentCode?.toLowerCase() &&
        list.status === ExamRegistrationStatusType.REGISTERED
    );

    if (!studentExamRegistration) {
      throw new NotFoundException(SAFE_MESSAGES.NOT_FOUND);
    } else if (studentExamRegistration.isAccessGranted === false)
      throw new BadRequestException(SAFE_MESSAGES.ACCESS_DENIED);

    const examAttempt = examSession.examAttempts?.find((p) => p.studentId === studentId);

    return {
      examSession,
      studentExamRegistration,
      examAttempt
    };
  }

  private async handleFaceVerification(
    file: Express.Multer.File | undefined,
    examSessionId: string,
    studentCode: string,
    accountId: string
  ) {
    // Lấy ra embedding đã đăng kí
    const faceEmbedding = await this.profileService.getFaceEmbeddingByAccountId(accountId);
    if (!faceEmbedding || (Array.isArray(faceEmbedding) && faceEmbedding.length === 0)) {
      throw new BadRequestException('Tài khoản chưa đăng kí ảnh cá nhân');
    }
    // Xác thực khuôn mặt
    const { match, ...data } = await this.faceVerificationService.verifyFace(file!, faceEmbedding);

    if (!match) {
      // Lưu lý do fail sau này audit
      await this.handleFailedFaceVerification(examSessionId, studentCode);
      throw new BadRequestException('Khuôn mặt không hợp lệ');
    }
    await this.handleSuccessFaceVerification(examSessionId, studentCode);
  }

  private async handleFailedFaceVerification(examSessionId: string, studentCode: string) {
    await this.examRegistrationservice.updateByStudentCodeAndExamSessionId(examSessionId, studentCode, {
      faceVerificationResult: FaceVerificationResult.FAILED
    });
  }

  private async handleSuccessFaceVerification(examSessionId: string, studentCode: string) {
    await this.examRegistrationservice.updateByStudentCodeAndExamSessionId(examSessionId, studentCode, {
      faceVerificationResult: FaceVerificationResult.PASSED
    });
  }
  private async handleFirstTimeJoin(
    examSessionId: string,
    studentId: string,
    ip: string,
    examSession: any,
    studentCode: string
  ) {
    const examVariants = ExamShuffleHelper.generateExamVariants(
      examSession.examDetail.parts,
      examSession.examDetail.examCodes
    );
    // Random lấy 1 đề trong mảng examVariants
    if (
      Array.isArray(examVariants) &&
      examVariants.length > 0 &&
      examVariants.some((variant: any) => variant.examCode)
    ) {
      const randomIndex = Math.floor(Math.random() * examVariants.length);
      examSession.examDetail = examVariants[randomIndex];
      // Tạo participant
      let examAttempt: any;
      try {
        examAttempt = await this.examAttemptService.create({
          examSessionId,
          studentId,
          examId: examSession.randomExamId,
          examCode: examVariants[randomIndex].examCode,
          ip
        });
      } catch (error) {
        if ((error as any)?.code === 'P2002') {
          throw new ConflictException('Dữ liệu đã tồn tại');
        }
        throw error;
      }
      examSession.examDetail = {
        ...examSession.examDetail,
        ...examVariants[randomIndex]
      };
      this.sseService.emitEvent({
        examSessionId,
        type: 'STUDENT_JOINED',
        data: { studentId, studentCode },
        timestamp: new Date()
      });

      return this.toJoinExamSessionDetail({ ...examSession, examAttemptId: examAttempt.examAttemptId });
    } else {
      throw new InternalServerErrorException('Đã xảy ra lỗi khi vào ca thi');
    }
  }

  private async handleResumeExam(
    examSessionId: string,
    studentId: string,
    examIdOld: string,
    examAttemptId: string,
    examCode: string,
    ip: string,
    examSession: any,
    studentCode: string
  ) {
    // ✅ Lấy đúng examDetail theo examId đã lưu
    const examDetail = examSession.examSet?.exams?.find((exam: any) => exam.examId === examIdOld) ?? null;
    if (!examDetail || !examCode) throw new BadRequestException('Đề thi không còn khả dụng');
    const examVariant = Array.isArray(examDetail.examCodes)
      ? ExamShuffleHelper.generateExamVariants(examDetail.parts, examDetail.examCodes).find(
          (variant) => variant.examCode === examCode
        )
      : undefined;
    const examDetailFinal = {
      ...examDetail,
      examCode,
      parts: examVariant?.parts ?? ExamShuffleHelper.shuffleExam(examDetail.parts, examAttemptId)
    };

    const [, cachedSubmission] = await Promise.all([
      this.examAttemptService.update(examAttemptId, {
        status: ExamAttemptStatus.IN_PROGRESS,
        ip
      }),
      this.examDraftService.getCachedSubmission(examSessionId, studentId)
    ]);

    this.sseService.emitEvent({
      examSessionId,
      type: 'STUDENT_JOINED',
      data: { studentId, studentCode },
      timestamp: new Date()
    });
    const result = this.toJoinExamSessionDetail({
      ...examSession,
      examAttemptId,
      randomExamId: examIdOld,
      examDetail: examDetailFinal
    });

    return {
      ...result,
      cachedSubmission: cachedSubmission || null
    };
  }

  async setExamSessionLockState(examSessionId: string, isLocked: boolean) {
    if (isLocked === true) {
      return await this.lockExamSession(examSessionId);
    } else {
      return await this.unlockExamSession(examSessionId);
    }
  }

  async lockExamSession(examSessionId: string) {
    return await this.examSessionRepo.updateById(examSessionId, { isLocked: true });
  }

  async unlockExamSession(examSessionId: string) {
    return await this.examSessionRepo.updateById(examSessionId, { isLocked: false });
  }

  async setPauseState(examSessionId: string, isPaused: boolean) {
    if (isPaused) return await this.pauseExamSession(examSessionId);
    else return await this.resumeExamSession(examSessionId);
  }

  async pauseExamSession(examSessionId: string) {
    await this.getInProgressExamSessionOrThrow(examSessionId);
    const now = new Date();

    const result = await this.prisma.$transaction(async (tx) => {
      const updatedAttempts = await tx.$queryRaw<Array<{ studentId: string; consumedTime: number }>>(
        Prisma.sql`
          UPDATE exam_attempts
          SET
            consumed_time = consumed_time
              + CASE
                  WHEN status IN ('IN_PROGRESS', 'DISCONNECTED')
                    THEN GREATEST(
                      0,
                      FLOOR(
                        EXTRACT(EPOCH FROM (${now}::timestamptz - COALESCE(last_resumed_at, start_time)))
                      )
                    )::int
                  ELSE 0
                END,
            status = 'PAUSE'
          WHERE exam_session_id = ${examSessionId}
            AND status IN ('IN_PROGRESS', 'DISCONNECTED')
          RETURNING
            student_id AS "studentId",
            consumed_time AS "consumedTime"
        `
      );

      const examSession = await tx.examSession.update({
        where: {
          examSessionId
        },
        data: {
          status: PrismaExamSessionStatus.PAUSE
        }
      });
      return {
        examSession,
        updatedAttempts
      };
    });

    // Gọi đúng notifyAttemptPaused với 2 tham số: examSessionId và payload
    this.sseService.notifyAttemptPaused(examSessionId, {
      status: 'PAUSE',
      updatedAttempts: result.updatedAttempts.map((attempt) => ({
        studentId: attempt.studentId,
        consumedTime: attempt.consumedTime ?? 0
      }))
    });

    return result;
  }

  async resumeExamSession(examSessionId: string) {
    await this.ensureExamSessionValid(examSessionId, PrismaExamSessionStatus.PAUSE);

    const now = new Date();

    const result = await this.prisma.$transaction(async (tx) => {
      const updatedAttempts = await tx.$queryRaw<Array<{ studentId: string; consumedTime: number }>>(
        Prisma.sql`
          UPDATE exam_attempts
          SET
            status = 'IN_PROGRESS',
            last_resumed_at = ${now}::timestamptz
          WHERE exam_session_id = ${examSessionId}
            AND status = 'PAUSE'
          RETURNING
            student_id AS "studentId",
            consumed_time AS "consumedTime"
        `
      );

      const examSession = await tx.examSession.update({
        where: {
          examSessionId
        },
        data: {
          status: PrismaExamSessionStatus.IN_PROGRESS
        }
      });

      return {
        examSession,
        updatedAttempts,
        resumedAt: now
      };
    });

    // Emit 1 event về phòng thi, FE sẽ xử lý danh sách
    this.sseService.notifyAttemptResumed(examSessionId, {
      status: 'IN_PROGRESS',
      updatedAttempts: result.updatedAttempts.map((attempt) => ({
        studentId: attempt.studentId,
        consumedTime: attempt.consumedTime ?? 0,
        lastResumedAt: result.resumedAt
      }))
    });

    return result;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  toJoinExamSessionDetail(examSession: any) {
    return {
      examAttemptId: examSession.examAttemptId,
      examSessionId: examSession.examSessionId,
      startTime: examSession.startTime,
      endTime: examSession.endTime,
      duration: examSession.duration,
      isCameraRequired: examSession.isCameraRequired,
      randomExamId: examSession.randomExamId,
      examDetail: examSession.examDetail ?? null
    };
  }
}
