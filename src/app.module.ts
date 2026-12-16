import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import type { ConfigType } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import * as crypto from 'node:crypto';
import { AnalyticsModule } from './analytics/analytics.module';
import { AuthModule } from './auth/auth.module';
import { ClubsModule } from './clubs/clubs.module';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { RedisThrottlerStorage } from './common/throttler/redis-throttler.storage';
import { appConfig, configLoaders, redisConfig } from './config';
import { validateEnv } from './config/env.validation';
import { HealthModule } from './health/health.module';
import { MailerModule } from './mailer/mailer.module';
import { MatchesModule } from './matches/matches.module';
import { PaymentsModule } from './payments/payments.module';
import { PlayersModule } from './players/players.module';
import { PrismaModule } from './prisma/prisma.module';
import { SponsorsModule } from './sponsors/sponsors.module';
import { TeamsModule } from './teams/teams.module';
import { TokenCleanupModule } from './token-cleanup/token-cleanup.module';
import { TournamentsModule } from './tournaments/tournaments.module';
import { UsersModule } from './users/users.module';

const isTestEnv = process.env.NODE_ENV === 'test';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnv,
      load: configLoaders,
    }),
    LoggerModule.forRootAsync({
      inject: [appConfig.KEY],
      useFactory: (app: ConfigType<typeof appConfig>) => {
        const isDev = app.nodeEnv === 'development';
        const isTest = app.nodeEnv === 'test';

        return {
          pinoHttp: {
            level: isTest ? 'silent' : isDev ? 'debug' : 'info',
            genReqId: (req, res) => {
              const header = req.headers['x-request-id'];
              const id =
                typeof header === 'string' &&
                header.length > 0 &&
                header.length <= 128
                  ? header
                  : crypto.randomUUID();
              res.setHeader('X-Request-Id', id);
              return id;
            },
            redact: {
              paths: [
                'req.headers.authorization',
                'req.headers.cookie',
                'res.headers["set-cookie"]',
                'req.body.password',
                'req.body.currentPassword',
                'req.body.newPassword',
              ],
              censor: '[REDACTED]',
            },
            autoLogging: {
              ignore: req => req.url === '/health' || req.url === '/ready',
            },
            ...(isDev
              ? {
                  transport: {
                    target: 'pino-pretty',
                    options: { colorize: true, singleLine: true },
                  },
                }
              : {}),
          },
        };
      },
    }),
    ThrottlerModule.forRootAsync({
      inject: [appConfig.KEY, redisConfig.KEY],
      useFactory: (
        app: ConfigType<typeof appConfig>,
        redis: ConfigType<typeof redisConfig>,
      ) => ({
        throttlers: [
          {
            ttl: 60_000,
            limit: 100,
          },
        ],
        ...(app.nodeEnv === 'test'
          ? {}
          : { storage: new RedisThrottlerStorage(redis.url) }),
      }),
    }),
    ...(isTestEnv
      ? []
      : [
          BullModule.forRootAsync({
            inject: [redisConfig.KEY],
            useFactory: (redis: ConfigType<typeof redisConfig>) => ({
              connection: {
                url: redis.url,
                maxRetriesPerRequest: null,
              },
            }),
          }),
        ]),
    PrismaModule,
    MailerModule,
    AuthModule,
    UsersModule,
    PlayersModule,
    TeamsModule,
    ClubsModule,
    SponsorsModule,
    PaymentsModule,
    TournamentsModule,
    MatchesModule,
    AnalyticsModule,
    HealthModule,
    TokenCleanupModule,
  ],
  providers: [
    ThrottlerGuard,
    {
      provide: APP_GUARD,
      useExisting: ThrottlerGuard,
    },
    {
      provide: APP_GUARD,
      useExisting: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useExisting: RolesGuard,
    },
  ],
})
export class AppModule {}
