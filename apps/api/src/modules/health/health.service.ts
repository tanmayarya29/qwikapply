import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ConfigService } from '@nestjs/config';
import { Client as ElasticClient } from '@elastic/elasticsearch';
import Redis from 'ioredis';
import { resolveRole } from '../../common/process-role';

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);
  private elastic: ElasticClient;
  private redis: Redis;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {
    const esNode = this.config.get<string>('ELASTICSEARCH_NODE', 'http://localhost:9200');
    this.elastic = new ElasticClient({ node: esNode });
    
    this.redis = new Redis({
      host: this.config.get('REDIS_HOST', 'localhost'),
      port: this.config.get('REDIS_PORT', 6379),
      password: this.config.get('REDIS_PASSWORD') || undefined,
      lazyConnect: true,
    });
  }

  async checkAll() {
    const [db, redis, elastic, worker] = await Promise.all([
      this.checkDatabase(),
      this.checkRedis(),
      this.checkElasticsearch(),
      this.checkWorker(),
    ]);

    const isHealthy = db && redis && elastic && worker;

    return {
      status: isHealthy ? 'healthy' : 'degraded',
      role: resolveRole(this.config.get<string>('ROLE')),
      timestamp: new Date().toISOString(),
      services: {
        database: db ? 'up' : 'down',
        redis: redis ? 'up' : 'down',
        elasticsearch: elastic ? 'up' : 'down',
        worker: worker ? 'up' : 'down',
        api: 'up',
      },
    };
  }

  /** The background worker's shortest job starts every 5 minutes, so silence for 15 means it is not running. */
  private async checkWorker() {
    try {
      return !!(await this.prisma.scheduledJob.findFirst({ where: { startedAt: { gte: new Date(Date.now() - 15 * 60_000) } }, select: { name: true } }));
    } catch {
      return false;
    }
  }

  private async checkDatabase() {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return true;
    } catch {
      return false;
    }
  }

  private async checkRedis() {
    try {
      await this.redis.connect();
      const pong = await this.redis.ping();
      this.redis.disconnect();
      return pong === 'PONG';
    } catch {
      return false;
    }
  }

  private async checkElasticsearch() {
    try {
      return await this.elastic.ping();
    } catch {
      return false;
    }
  }
}
