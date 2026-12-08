import { Injectable } from '@nestjs/common';
import { Prisma } from 'generated/prisma/client';
import { PrismaService } from 'modules/prisma/prisma.service';

import { ResultSearchDto } from '../dtos';

@Injectable()
export class ResultRepository {
  constructor(private readonly prisma: PrismaService) {}

  private buildSearchWhere(query: ResultSearchDto): Prisma.ResultWhereInput {
    const { studentCode, examSessionId, minTotalScore, maxTotalScore } = query;

    const examAttemptWhere: Prisma.ExamAttemptWhereInput = {
      ...(examSessionId && { examSessionId }),
      ...(studentCode && {
        student: {
          studentCode: {
            contains: studentCode,
            mode: 'insensitive'
          }
        }
      })
    };

    const scoreFilter =
      minTotalScore !== undefined || maxTotalScore !== undefined
        ? ({
            path: ['totalScore'],
            ...(minTotalScore !== undefined && { gte: minTotalScore }),
            ...(maxTotalScore !== undefined && { lte: maxTotalScore })
          } as Prisma.JsonFilter)
        : undefined;

    return {
      ...(scoreFilter && { scoreDetail: scoreFilter }),
      ...(Object.keys(examAttemptWhere).length > 0 && { examAttempt: examAttemptWhere })
    };
  }

  async findManyByStudentId(studentId: string) {
    return this.prisma.result.findMany({
      where: {
        examAttempt: {
          studentId
        }
      },
      select: {
        resultId: true,
        scoreDetail: true,
        status: true,
        examAttempt: {
          select: {
            studentId: true,
            student: {
              select: {
                studentCode: true,
                account: {
                  select: {
                    profile: {
                      select: {
                        fullName: true
                      }
                    }
                  }
                }
              }
            },
            examSession: {
              select: {
                date: true,
                examSessionId: true,
                examSessionCode: true
              }
            }
          }
        }
      },
      orderBy: {
        examAttempt: {
          startTime: 'desc'
        }
      }
    });
  }

  async findManyBySearch(query: ResultSearchDto) {
    const { skip, limit, sortOrder, studentCode, examSessionId, minTotalScore, maxTotalScore } = query;
    const conditions: Prisma.Sql[] = [];
    if (studentCode) {
      conditions.push(Prisma.sql`AND s.student_code ILIKE ${`%${studentCode}%`}`);
    }
    if (examSessionId) {
      conditions.push(Prisma.sql`AND ea.exam_session_id = ${examSessionId}`);
    }
    if (minTotalScore !== undefined) {
      conditions.push(Prisma.sql`AND (r.score_detail->>'totalScore')::numeric >= ${minTotalScore}`);
    }
    if (maxTotalScore !== undefined) {
      conditions.push(Prisma.sql`AND (r.score_detail->>'totalScore')::numeric <= ${maxTotalScore}`);
    }

    const filterSql = conditions.length > 0 ? Prisma.join(conditions, ' ') : Prisma.empty;
    const orderedIds = await this.prisma.$queryRaw<Array<{ result_id: string }>>`
      SELECT r.result_id
      FROM results r
      INNER JOIN exam_attempts ea ON ea.exam_attempt_id = r.exam_attempt_id
      INNER JOIN students s ON s.student_id = ea.student_id
      WHERE 1 = 1
      ${filterSql}
      ORDER BY
        CASE
          WHEN ${sortOrder} = 'asc' AND jsonb_typeof(r.score_detail->'totalScore') = 'number'
          THEN (r.score_detail->>'totalScore')::numeric
          ELSE NULL
        END ASC NULLS LAST,
        CASE
          WHEN ${sortOrder} = 'desc' AND jsonb_typeof(r.score_detail->'totalScore') = 'number'
          THEN (r.score_detail->>'totalScore')::numeric
          ELSE NULL
        END DESC NULLS LAST,
        r.result_id ASC
      LIMIT ${limit}
      OFFSET ${skip}
    `;

    if (orderedIds.length === 0) return [];

    const rows = await this.prisma.result.findMany({
      where: { resultId: { in: orderedIds.map(({ result_id }) => result_id) } },
      select: {
        resultId: true,
        scoreDetail: true,
        status: true,
        examAttempt: {
          select: {
            studentId: true,
            student: {
              select: {
                studentCode: true,
                account: {
                  select: {
                    profile: {
                      select: {
                        fullName: true
                      }
                    }
                  }
                }
              }
            },
            examSession: {
              select: {
                examSessionId: true,
                examSessionCode: true
              }
            }
          }
        }
      }
    });

    const rowsById = new Map(rows.map((row) => [row.resultId, row]));
    return orderedIds.map(({ result_id }) => rowsById.get(result_id)).filter((row) => row !== undefined);
  }

  async countBySearch(query: ResultSearchDto): Promise<number> {
    return this.prisma.result.count({
      where: this.buildSearchWhere(query)
    });
  }

  async findOneById(resultId: string) {
    return this.prisma.result.findUnique({
      where: { resultId },
      select: {
        resultId: true,
        scoreDetail: true,
        status: true,
        examAttempt: {
          select: {
            studentId: true,
            student: {
              select: {
                studentCode: true,
                account: {
                  select: {
                    profile: {
                      select: {
                        fullName: true
                      }
                    }
                  }
                }
              }
            },
            examSession: {
              select: {
                examSessionId: true,
                examSessionCode: true
              }
            }
          }
        }
      }
    });
  }
}
