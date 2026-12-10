import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';

import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Observable, tap } from 'rxjs';

@Injectable()
export class ExamProcessingTimeInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (process.env.PROJECT_STAGE !== 'test') return next.handle();

    const http = context.switchToHttp();
    const requestId = http.getRequest<Request>().get('x-request-id');
    const correlationId = requestId && /^[a-zA-Z0-9._-]{1,128}$/.test(requestId) ? requestId : randomUUID();
    const response = http.getResponse<Response>();
    const startedAt = performance.now();

    return next.handle().pipe(
      tap(() => {
        response.setHeader('X-Request-ID', correlationId);
        response.setHeader('X-Exam-Processing-Ms', (performance.now() - startedAt).toFixed(3));
      })
    );
  }
}
