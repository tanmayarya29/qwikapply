import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma } from '@prisma/client';

export interface JobApplicationPatternData {
  url: string;
  jobTitle?: string;
  company?: string;
  platform: string;
  isEasyApply?: boolean;
  patternType: string;
  formFieldCount?: number;
  estimatedTime?: number;
  metadata?: Record<string, any>;
}

@Injectable()
export class JobApplicationPatternService {
  private readonly logger = new Logger(JobApplicationPatternService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Record or update a job application pattern
   * Used to track which jobs are "easy apply" vs full forms
   */
  async recordPattern(userId: string, data: JobApplicationPatternData) {
    try {
      const existing = await this.prisma.jobApplicationPattern.findFirst({
        where: {
          userId,
          url: data.url,
        },
      });

      if (existing) {
        // Update existing pattern
        await this.prisma.jobApplicationPattern.update({
          where: { id: existing.id },
          data: {
            jobTitle: data.jobTitle || existing.jobTitle,
            company: data.company || existing.company,
            isEasyApply: data.isEasyApply ?? existing.isEasyApply,
            patternType: data.patternType || existing.patternType,
            formFieldCount: data.formFieldCount ?? existing.formFieldCount,
            estimatedTime: data.estimatedTime ?? existing.estimatedTime,
            applicationsUsed: { increment: 1 },
            lastApplied: new Date(),
            metadata: data.metadata
              ? (data.metadata as Prisma.InputJsonValue)
              : (existing.metadata ?? undefined) as Prisma.InputJsonValue | undefined,
          },
        });
        this.logger.debug(`Updated pattern for URL: ${data.url}`);
      } else {
        // Create new pattern
        await this.prisma.jobApplicationPattern.create({
          data: {
            userId,
            url: data.url,
            jobTitle: data.jobTitle,
            company: data.company,
            platform: data.platform,
            isEasyApply: data.isEasyApply ?? false,
            patternType: data.patternType,
            formFieldCount: data.formFieldCount,
            estimatedTime: data.estimatedTime,
            applicationsUsed: 1,
            lastApplied: new Date(),
            metadata: data.metadata ? (data.metadata as Prisma.InputJsonValue) : undefined,
          },
        });
        this.logger.debug(`Recorded new pattern for URL: ${data.url}`);
      }
    } catch (error) {
      this.logger.error(
        `Failed to record pattern for ${data.url}: ${error.message}`,
        error,
      );
    }
  }

  /**
   * Get pattern for a specific URL
   */
  async getPattern(userId: string, url: string) {
    try {
      return await this.prisma.jobApplicationPattern.findFirst({
        where: {
          userId,
          url,
        },
      });
    } catch (error) {
      this.logger.error(`Failed to get pattern for ${url}: ${error.message}`, error);
      return null;
    }
  }

  /**
   * Check if URL is a LinkedIn Easy Apply job
   */
  async isEasyApply(userId: string, url: string): Promise<boolean> {
    try {
      const pattern = await this.getPattern(userId, url);
      return pattern?.isEasyApply ?? false;
    } catch (error) {
      this.logger.error(`Failed to check if easy apply: ${error.message}`, error);
      return false;
    }
  }

  /**
   * Get all Easy Apply jobs for a user
   * These are higher priority (faster to complete)
   */
  async getEasyApplyJobs(userId: string) {
    try {
      return await this.prisma.jobApplicationPattern.findMany({
        where: {
          userId,
          isEasyApply: true,
        },
        orderBy: {
          estimatedTime: 'asc',
        },
      });
    } catch (error) {
      this.logger.error(
        `Failed to get easy apply jobs: ${error.message}`,
        error,
      );
      return [];
    }
  }

  /**
   * Get all external ATS form jobs for a user
   */
  async getExternalAtsJobs(userId: string) {
    try {
      return await this.prisma.jobApplicationPattern.findMany({
        where: {
          userId,
          patternType: 'external_ats',
        },
        orderBy: {
          estimatedTime: 'asc',
        },
      });
    } catch (error) {
      this.logger.error(
        `Failed to get external ATS jobs: ${error.message}`,
        error,
      );
      return [];
    }
  }

  /**
   * Get all patterns for a platform
   */
  async getPlatformPatterns(userId: string, platform: string) {
    try {
      return await this.prisma.jobApplicationPattern.findMany({
        where: {
          userId,
          platform,
        },
        orderBy: { lastApplied: 'desc' },
      });
    } catch (error) {
      this.logger.error(
        `Failed to get platform patterns: ${error.message}`,
        error,
      );
      return [];
    }
  }

  /**
   * Get all patterns for a company
   */
  async getCompanyPatterns(userId: string, company: string) {
    try {
      return await this.prisma.jobApplicationPattern.findMany({
        where: {
          userId,
          company,
        },
        orderBy: { applicationsUsed: 'desc' },
      });
    } catch (error) {
      this.logger.error(
        `Failed to get company patterns: ${error.message}`,
        error,
      );
      return [];
    }
  }

  /**
   * Get patterns sorted by priority
   * Priority order: Easy Apply (fastest), then by estimated time, then by frequency
   */
  async getPrioritizedPatterns(userId: string) {
    try {
      return await this.prisma.jobApplicationPattern.findMany({
        where: { userId },
        orderBy: [
          { isEasyApply: 'desc' },
          { estimatedTime: 'asc' },
          { applicationsUsed: 'desc' },
        ],
      });
    } catch (error) {
      this.logger.error(
        `Failed to get prioritized patterns: ${error.message}`,
        error,
      );
      return [];
    }
  }

  /**
   * Estimate application difficulty based on form field count
   */
  private estimateDifficulty(fieldCount?: number): string {
    if (!fieldCount) return 'unknown';
    if (fieldCount <= 3) return 'easy';
    if (fieldCount <= 7) return 'medium';
    return 'complex';
  }

  /**
   * Update pattern with estimated time after application completion
   */
  async updateEstimatedTime(userId: string, url: string, actualTime: number) {
    try {
      const pattern = await this.getPattern(userId, url);
      if (!pattern) return;

      // Calculate weighted average with existing estimate
      const newEstimate =
        pattern.estimatedTime && pattern.applicationsUsed > 1
          ? Math.round(
              (pattern.estimatedTime * (pattern.applicationsUsed - 1) +
                actualTime) /
                pattern.applicationsUsed,
            )
          : actualTime;

      await this.prisma.jobApplicationPattern.update({
        where: { id: pattern.id },
        data: {
          estimatedTime: newEstimate,
        },
      });
      this.logger.debug(
        `Updated estimated time for ${url}: ${newEstimate}ms`,
      );
    } catch (error) {
      this.logger.error(
        `Failed to update estimated time: ${error.message}`,
        error,
      );
    }
  }
}
