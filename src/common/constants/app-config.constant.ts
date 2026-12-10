import { env } from 'config';

export const AppConfig = {
  STAGES: {
    DEV: 'dev',
    PRODUCTION: 'production',
    TEST: 'test'
  },
  LOGGER: {
    LOGTAIL_LEVEL: 'warn',
    CONSOLE_LEVEL: 'debug'
  },

  ROLE: {
    STUDENT: 'STUDENT',
    TEACHER: 'TEACHER',
    ADMIN: 'ADMIN'
  },

  DOMAIN: {
    FE: (process.env.FRONTEND_URL || (env.PROJECT_STAGE === 'production' ? '' : 'http://localhost:3001')).replace(
      /\/$/,
      ''
    ),
    BE: 'http://localhost:3000',
    API_PY: process.env.API_PY || 'http://localhost:8000'
  },
  PASSWORD: {
    MIN_LENGTH: 6,
    SALT_ROUNDS: 10
  },
  ALLOWED_BUCKETS: [env.SUPABASE_STORAGE_BUCKET_EXAM],

  CORS: {
    ORIGINS: process.env.CORS_ORIGINS ? process.env.CORS_ORIGINS.split(',') : 'http://localhost:3001',
    METHODS: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
    CREDENTIALS: true
  }
} as const;
