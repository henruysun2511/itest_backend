import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { StudentAnswerService } from 'modules/student-answer/services/student-answer.service';
import { paginate } from 'shared/helpers';
import { AppConfig, SAFE_MESSAGES } from 'common/constants';
import { IAccountRequest } from 'shared/interfaces';

import { ResultSearchDto } from '../dtos';
import { ResultRepository } from '../repositories/result.repository';

@Injectable()
export class ResultService {
  constructor(
    private readonly studentAnswerService: StudentAnswerService,
    private readonly resultRepo: ResultRepository
  ) {}

  async getStudentEssayAnswersForGrading(resultId: string) {
    return await this.studentAnswerService.getStudentEssayAnswersForGrading(resultId);
  }

  async getResultsByStudentId(studentId: string) {
    if (!studentId) {
      throw new BadRequestException('Student code is missing from the session');
    }

    const results = await this.resultRepo.findManyByStudentId(studentId);

    return results.map((result) => ({
      date: result.examAttempt.examSession?.date ?? null,
      resultId: result.resultId,
      examSessionId: result.examAttempt.examSession?.examSessionId ?? null,
      examSessionCode: result.examAttempt.examSession?.examSessionCode ?? null,
      studentId: result.examAttempt.studentId,
      studentCode: result.examAttempt.student?.studentCode ?? null,
      fullName: result.examAttempt.student?.account?.profile?.fullName ?? null,
      scoreDetail: result.status === 'PUBLISHED' ? result.scoreDetail ?? null : null,
      status: result.status
    }));
  }

  async searchResults(query: ResultSearchDto) {
    const [raw, total] = await Promise.all([
      this.resultRepo.findManyBySearch(query),
      this.resultRepo.countBySearch(query)
    ]);

    const data = raw.map((result) => ({
      resultId: result.resultId,
      examSessionId: result.examAttempt.examSession?.examSessionId ?? null,
      examSessionCode: result.examAttempt.examSession?.examSessionCode ?? null,
      studentId: result.examAttempt.studentId,
      studentCode: result.examAttempt.student?.studentCode ?? null,
      fullName: result.examAttempt.student?.account?.profile?.fullName ?? null,
      totalScore: this.extractTotalScore(result.scoreDetail),
      status: result.status
    }));

    return paginate(data, total, query);
  }

  async getResultById(resultId: string, account?: IAccountRequest) {
    const result = await this.resultRepo.findOneById(resultId);

    if (!result) {
      throw new NotFoundException('Không tìm thấy kết quả ');
    }

    const resultOwner = result.examAttempt.student?.studentCode ?? result.examAttempt.studentId;
    if (account?.roleName === AppConfig.ROLE.STUDENT && resultOwner !== account.numberCode) {
      throw new NotFoundException(SAFE_MESSAGES.NOT_FOUND);
    }

    return {
      resultId: result.resultId,
      examSessionId: result.examAttempt.examSession?.examSessionId ?? null,
      examSessionCode: result.examAttempt.examSession?.examSessionCode ?? null,
      studentId: result.examAttempt.studentId,
      studentCode: result.examAttempt.student?.studentCode ?? null,
      fullName: result.examAttempt.student?.account?.profile?.fullName ?? null,
      scoreDetail:
        account?.roleName === AppConfig.ROLE.STUDENT && result.status !== 'PUBLISHED'
          ? null
          : result.scoreDetail ?? null,
      status: result.status
    };
  }

  private extractTotalScore(scoreDetail: unknown): number | null {
    if (!scoreDetail || typeof scoreDetail !== 'object' || Array.isArray(scoreDetail)) {
      return null;
    }

    const totalScore = (scoreDetail as { totalScore?: unknown }).totalScore;

    if (typeof totalScore === 'number' && Number.isFinite(totalScore)) {
      return totalScore;
    }

    if (typeof totalScore === 'string') {
      const parsed = Number(totalScore);
      return Number.isFinite(parsed) ? parsed : null;
    }

    return null;
  }
}
