import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Client } from '@elastic/elasticsearch';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class SearchService implements OnModuleInit {
  private readonly logger = new Logger(SearchService.name);
  private client: Client;
  private readonly indexName = 'job_listings';

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    const node = this.config.get<string>('ELASTICSEARCH_NODE', 'http://localhost:9200');
    this.client = new Client({ node });
  }

  async onModuleInit() {
    try {
      const isConnected = await this.client.ping();
      if (isConnected) {
        this.logger.log('✅ Elasticsearch connected');
        await this.initializeIndex();
      } else {
        this.logger.warn('Failed to connect to Elasticsearch');
      }
    } catch (err: any) {
      this.logger.warn(`Elasticsearch connection failed: ${err.message}. Is the container running?`);
    }
  }

  private async initializeIndex() {
    try {
      const exists = await this.client.indices.exists({ index: this.indexName });
      if (!exists) {
        await this.client.indices.create({
          index: this.indexName,
          mappings: {
            properties: {
              id: { type: 'keyword' },
              title: { type: 'text' },
              description: { type: 'text' },
              companyName: { type: 'keyword' },
              location: { type: 'text' },
              platform: { type: 'keyword' },
              scrapedAt: { type: 'date' },
            },
          },
        });
        this.logger.log(`Created index: ${this.indexName}`);
      }
    } catch (err: any) {
      this.logger.error(`Index initialization failed: ${err.message}`);
    }
  }

  async indexJob(job: any) {
    try {
      await this.client.index({
        index: this.indexName,
        id: job.id,
        document: {
          id: job.id,
          title: job.title,
          description: job.description,
          companyName: job.company?.name || 'Unknown',
          location: job.location,
          platform: job.platform,
          scrapedAt: job.scrapedAt,
        },
      });
    } catch (err: any) {
      this.logger.error(`Failed to index job ${job.id}: ${err.message}`);
    }
  }

  async searchJobs(query: string) {
    try {
      const result = await this.client.search({
        index: this.indexName,
        query: {
          multi_match: {
            query,
            fields: ['title^3', 'description', 'companyName'],
            fuzziness: 'AUTO',
          },
        },
      });
      return result.hits.hits.map((hit: any) => hit._source);
    } catch (err: any) {
      this.logger.error(`Search failed: ${err.message}`);
      return [];
    }
  }
}
