# Redis & Message Queue — Danh sách file và dòng sử dụng

## 1. Cấu hình & Kết nối Redis

- `src/config/redis.config.ts` — Tạo singleton `ioredis` với host/port/password từ env, retry strategy, keep-alive
- `src/config/queue.config.ts` — Cấu hình BullMQ dùng chung Redis connection (connection, prefix, defaultJobOptions, worker options)
- `src/config/index.ts` — Barrel re-export `redis.config` và `queue.config`

## 2. Module Redis

- `src/modules/redis/redis.module.ts` — NestJS RedisModule: provider `REDIS_CLIENT`, `RedisService`, exports
- `src/modules/redis/redis.service.ts` — `RedisService`: wrapper ioredis (set/get/hset/hmset/hgetall/expire/TTL/delete/enableExpiredEvents/createSubscriber)
- `src/modules/redis/redis.controller.ts` — `@Controller('redis')` placeholder, chưa có route

## 3. Constants & Utils (Redis)

- `src/common/constants/redis-key.constant.ts` — `RedisKey = {}` placeholder
- `src/common/constants/redis-ttl.constant.ts` — `REDIS_TTL.EXAM_PRESENCE = 10`
- `src/common/constants/index.ts` — Barrel re-export `redis-ttl.constant`
- `src/shared/utils/redis-key.util.ts` — `getCacheExamDraftKey()`, `getPresenceKey()`
- `src/shared/utils/index.ts` — Barrel re-export `redis-key.util`

## 4. BullMQ Queue — Cấu hình & Module

- `src/common/constants/queue.constant.ts` — `QueueName.FACE_VERIFICATION_QUEUE`, `JobName.FACE_VERIFICATION_JOB`
- `src/common/constants/index.ts` — Barrel re-export `queue.constant`
- `src/modules/queue/queue.module.ts` — `BullModule.registerQueue` cho `FACE_VERIFICATION_QUEUE`, provider & export `FaceVerificationProducer`
- `src/modules/queue/producers/face-verification.producer.ts` — Producer: `faceVerification(data)` thêm job với retry/backoff options
- `src/modules/queue/producers/index.ts` — Barrel re-export
- `src/modules/queue/interfaces/face-verification.interface.ts` — `IFaceVerificationJobData`
- `src/modules/queue/interfaces/index.ts` — Barrel re-export

## 5. BullMQ Worker (Consumer)

- `src/modules/workers/face-verification.processor.ts` — `@Processor('face-verification')`: deserialize ảnh → lấy embedding → gọi Python API → ghi fraud nếu REJECTED
- `src/modules/workers/worker.module.ts` — WorkerModule tổng hợp dependencies (QueueModule, ProfileModule, FaceVerificationModule, ExamSessionModule, FraudDetailModule, ExamAttemptModule)

## 6. EventEmitter (In-process Pub/Sub)

- `src/events/event-emitter.provider.ts` — `EventEmitterModule.forRoot()` với wildcard `audit.*`, dot delimiter, max 20 listeners
- `src/events/audit-log.events.ts` — `AuditLogEvent` class
- `src/events/audit-log.listener.ts` — `@OnEvent(AUDIT_LOG_EVENT)` → `AuditLogService.sendAuditLog()`
- `src/common/constants/event.constant.ts` — `AUDIT_LOG_EVENT = 'audit.created'`
- `src/common/constants/index.ts` — Barrel re-export `event.constant`
- `src/modules/audit-log/interceptors/audit-log.interceptor.ts` — Interceptor emit `AUDIT_LOG_EVENT` sau mỗi request qua `EventEmitter2`

## 7. Module sử dụng Redis / Queue (kèm dòng cụ thể)

### 7a. `exam-attempt` module

| File | Dòng | Mô tả |
|------|------|-------|
| `exam-attempt.module.ts` | 3, 8, 25, 32 | Import `RedisModule` + `QueueModule` |
| `exam-attempt.service.ts` | 15 | Import `RedisService` |
| `exam-attempt.service.ts` | 28 | Import `Redis` (ioredis type) |
| `exam-attempt.service.ts` | 37 | Import `FaceVerificationProducer` |
| `exam-attempt.service.ts` | 66 | Inject `redisService: RedisService` |
| `exam-attempt.service.ts` | 69 | Inject `faceVerificationQueue: FaceVerificationProducer` |
| `exam-attempt.service.ts` | 79 | `this.redisService.enableExpiredEvents()` — bật key-expiry notify |
| `exam-attempt.service.ts` | 80 | `this.redisService.createSubscriber()` — tạo subscriber riêng |
| `exam-attempt.service.ts` | 82 | `subscribe('__keyevent@0__:expired')` — lắng nghe sự kiện hết hạn |
| `exam-attempt.service.ts` | 83–95 | Xử lý expired key → `handlePresenceExpired()` |
| `exam-attempt.service.ts` | 105–106 | `unsubscribe` + `disconnect` subscriber |
| `exam-attempt.service.ts` | 164, 168 | `saveDraft()` + `redisService.expire()` |
| `exam-attempt.service.ts` | 190, 702, 716 | `redisService.get/set` — cache đáp án chuẩn |
| `exam-attempt.service.ts` | 226, 278, 872 | `redisService.delete` — xóa draft |
| `exam-attempt.service.ts` | 392, 919 | `getDraftAnswersByKey()` / `hgetall` — đọc draft từ Redis |
| `exam-attempt.service.ts` | 1075, 1079, 1082 | `get/set/expire` presence key — heartbeat |
| `exam-attempt.service.ts` | 1158 | `faceVerificationQueue.faceVerification()` — enqueue job |

### 7b. `exam-session` module

| File | Dòng | Mô tả |
|------|------|-------|
| `exam-session.module.ts` | 3, 6, 26, 30 | Import `RedisModule` + `QueueModule` |
| `exam-session.service.ts` | 29 | Import `RedisService` |
| `exam-session.service.ts` | 57 | Inject `redisService: RedisService` |
| `exam-session.service.ts` | 192 | `redisService.getTtl(answersKey)` |
| `exam-session.service.ts` | 195, 315 | `redisService.set` — cache đáp án chuẩn khi tạo ca thi |

### 7c. `exam-draft` module

| File | Dòng | Mô tả |
|------|------|-------|
| `exam-draft.module.ts` | 2, 8 | Import `RedisModule` |
| `exam-draft.service.ts` | 3 | Import `RedisService` |
| `exam-draft.service.ts` | 19 | Inject `redisService: RedisService` |
| `exam-draft.service.ts` | 45 | `redisService.hmset(draftKey, draftFields)` — lưu draft |
| `exam-draft.service.ts` | 48 | `redisService.expire(draftKey, ttlSeconds)` |
| `exam-draft.service.ts` | 68 | `redisService.hgetall(draftKey)` — đọc draft |
| `exam-draft.service.ts` | 106, 115 | `redisService.delete(draftKey)` — xóa draft |

## 8. AppModule — Đăng ký gốc

- `src/app.module.ts:44` — `BullModule.forRoot(defaultQueueRegisterOptions)`
- `src/app.module.ts:48` — `WorkerModule`
- `src/app.module.ts:66` — `RedisModule`

## 9. Package Dependencies

| Package | Version | Mục đích |
|---------|---------|----------|
| `@nestjs/bullmq` | ^11.0.4 | NestJS integration cho BullMQ |
| `bullmq` | ^5.70.1 | Queue framework (backed by Redis) |
| `ioredis` | ^5.9.2 | Redis client |
| `@nestjs/event-emitter` | ^3.0.1 | In-process event emitter |
