import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import { QueueName } from 'common/constants';

import { IFaceVerificationJobData } from '../interfaces';

@Injectable()
export class FaceVerificationProducer implements OnModuleDestroy {
  constructor(@InjectQueue(QueueName.FACE_VERIFICATION_QUEUE) private readonly faceVerificationQueue: Queue) {}

  private async bounded<T>(operation: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        operation,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Face verification queue unavailable')), 1500);
        })
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async onModuleDestroy() {
    await this.faceVerificationQueue.close();
  }

  async faceVerification(data: IFaceVerificationJobData) {
    // Do not issue a write after an initial connection wait has timed out.
    const client = await this.bounded(this.faceVerificationQueue.client);
    if (client.status !== 'ready') throw new Error('Face verification queue unavailable');
    await this.bounded(
      this.faceVerificationQueue.add(
        QueueName.FACE_VERIFICATION_QUEUE,
        {
          examAttemptId: data.examAttemptId,
          accountId: data.accountId,
          occurredAt: data.occurredAt,
          imageBuffer: data.imageBuffer
        },
        {
          attempts: 2,
          backoff: { type: 'fixed', delay: 3000 },
          removeOnComplete: true,
          removeOnFail: true
        }
      )
    );
  }
}
