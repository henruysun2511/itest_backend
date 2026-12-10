import { BullModule } from '@nestjs/bullmq';
import { Logger, Module } from '@nestjs/common';
import { Queue } from 'bullmq';
import { defaultQueueRegisterOptions } from 'config/queue.config';
import { env } from 'config/env.config';
import { QueueName } from 'common/constants';

import { FaceVerificationProducer } from './producers';

@Module({
  imports: [
    BullModule.registerQueue({
      name: QueueName.FACE_VERIFICATION_QUEUE
    })
  ],
  providers: [
    {
      provide: FaceVerificationProducer,
      useFactory: () => {
        // Only the HTTP producer is fail-fast. The registered BullMQ worker retains
        // its durable shared connection and the same queue name/prefix.
        const queue = new Queue(QueueName.FACE_VERIFICATION_QUEUE, {
          ...defaultQueueRegisterOptions,
          connection: {
            host: env.REDIS_HOST,
            port: Number(env.REDIS_PORT || '6379'),
            password: env.REDIS_PASSWORD || undefined,
            maxRetriesPerRequest: 0,
            enableOfflineQueue: false,
            autoResendUnfulfilledCommands: false,
            commandTimeout: 1000,
            connectTimeout: 2000
          }
        });
        const logger = new Logger(FaceVerificationProducer.name);
        queue.on('error', () => logger.warn('Face verification producer Redis unavailable'));
        return new FaceVerificationProducer(queue);
      }
    }
  ],
  exports: [FaceVerificationProducer]
})
export class QueueModule {}
