import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import redisClient from 'config/redis.config';
import Redis from 'ioredis';
import { CustomLogger } from 'logger/logger.service';

@Injectable()
export class RedisService {
  private readonly commandClient: Redis;

  constructor(
    @Inject('REDIS_CLIENT') private readonly redisClient: Redis,
    private readonly configService: ConfigService,
    private readonly logger: CustomLogger
  ) {
    // Keep BullMQ's shared client durable, but fail Redis-backed HTTP requests promptly during an outage.
    this.commandClient = redisClient.duplicate({
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      autoResendUnfulfilledCommands: false,
      commandTimeout: 2000
    });
    this.commandClient.on('error', (err) => this.logger.warn('Redis command connection error', err.message));
  }

  onModuleInit() {
    const isTestEnv = process.env.PROJECT_STAGE === 'test' || Boolean(process.env.JEST_WORKER_ID);

    this.redisClient.on('ready', () => {
      this.redisClient.config('SET', 'notify-keyspace-events', 'Ex').catch((error) => {
        this.logger.warn('Failed to restore Redis expired-key notifications', error);
      });
    });

    if (isTestEnv) return;

    redisClient.on('connect', () => {
      this.logger.log('Redis connected');
    });

    redisClient.on('ready', () => {
      this.logger.log('Redis ready');
    });

    redisClient.on('error', (err) => {
      this.logger.error('Redis error', err.message);
    });

    redisClient.on('close', () => {
      this.logger.warn('Redis connection closed');
    });

    redisClient.on('reconnecting', (delay) => {
      this.logger.log(`Redis reconnecting in ${delay}ms`);
    });

    redisClient.on('end', () => {
      this.logger.warn('Redis connection ended — no more retries');
    });
  }

  onModuleDestroy() {
    this.commandClient.disconnect();
  }
  /**
   * Lưu key -> value
   * @param key Redis key
   * @param value string value
   * @param exp TTL tính bằng giây (nếu có) — dùng 'EX' để set expiry
   * @returns Promise trả về result của lệnh SET
   */
  async set(key: string, value: string | number | object, ttl?: number): Promise<void> {
    const valueToStore = typeof value === 'object' ? JSON.stringify(value) : String(value);

    if (ttl) {
      await this.commandClient.set(key, valueToStore, 'EX', ttl);
    } else {
      await this.commandClient.set(key, valueToStore);
    }
  }

  /**
   * Lấy value theo key
   * @param key Redis key
   * @returns Promise<string | null>
   */
  async get(key: string): Promise<string | null> {
    return this.commandClient.get(key);
  }

  async hset(key: string, field: string, value: string | number | object): Promise<void> {
    const valueToStore = typeof value === 'object' ? JSON.stringify(value) : String(value);
    await this.commandClient.hset(key, field, valueToStore);
  }

  async hmset(key: string, values: Record<string, string | number | object>): Promise<void> {
    const entries = Object.entries(values);
    if (entries.length === 0) return;

    const flattened: string[] = [];
    for (const [field, value] of entries) {
      const valueToStore = typeof value === 'object' ? JSON.stringify(value) : String(value);
      flattened.push(field, valueToStore);
    }

    await this.commandClient.hset(key, ...flattened);
  }

  async hgetall(key: string): Promise<Record<string, string>> {
    return this.commandClient.hgetall(key);
  }

  async expire(key: string, ttl: number): Promise<void> {
    await this.commandClient.expire(key, ttl);
  }

  /**
   * Lấy TTL (Time To Live) của key
   * @param key Redis key
   * @returns Promise<number> TTL tính bằng giây (-2 nếu key không tồn tại, -1 nếu key không có expiry)
   */
  async getTtl(key: string): Promise<number> {
    return this.commandClient.ttl(key);
  }

  /**
   * Xoa key trong Redis
   * @param key Redis key
   * @returns Promise<number> so key bi xoa
   */
  async delete(key: string): Promise<number> {
    return this.commandClient.del(key);
  }

  // Shared Redis counters protect every Backend instance. Only rejected credential
  // attempts are counted to avoid blocking successful simultaneous exam logins.
  async isLoginBlocked(key: string): Promise<boolean> {
    return (await this.commandClient.exists(key + ':blocked')) > 0;
  }

  async recordLoginFailure(key: string): Promise<number> {
    const result = await this.commandClient.eval(
      "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],30) end; if n==10 then redis.call('SET',KEYS[2],'1','EX',60,'NX') end; return n",
      2,
      key + ':failures',
      key + ':blocked'
    );
    return Number(result);
  }

  async enableExpiredEvents(): Promise<void> {
    await this.redisClient.config('SET', 'notify-keyspace-events', 'Ex');
  }

  createSubscriber(): Redis {
    return this.redisClient.duplicate();
  }
}
