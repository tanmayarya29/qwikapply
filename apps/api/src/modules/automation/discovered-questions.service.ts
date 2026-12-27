import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { questionIdentity } from '../profile/answer-resolver';

export interface DiscoveredQuestionData {
  questionText: string;
  fieldType: string;
  company?: string;
  jobUrl?: string;
  platform?: string;
}

@Injectable()
export class DiscoveredQuestionsService {
  private readonly logger = new Logger(DiscoveredQuestionsService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Record a new question discovered during form filling
   * Increments frequency if question already exists for this user
   */
  async recordQuestion(userId: string, data: DiscoveredQuestionData) {
    try {
      const normalizedQuestion = this.normalizeQuestion(data.questionText);

      const existing = await this.prisma.discoveredQuestion.findFirst({
        where: {
          userId,
          questionText: normalizedQuestion,
          fieldType: data.fieldType,
          platform: data.platform,
        },
      });

      if (existing) {
        // Update existing question
        await this.prisma.discoveredQuestion.update({
          where: { id: existing.id },
          data: {
            frequency: { increment: 1 },
            lastEncountered: new Date(),
            company: data.company || existing.company,
            jobUrl: data.jobUrl || existing.jobUrl,
          },
        });
        this.logger.debug(
          `Updated question "${normalizedQuestion}" (frequency now: ${existing.frequency + 1})`,
        );
      } else {
        // Create new question
        await this.prisma.discoveredQuestion.create({
          data: {
            userId,
            questionText: normalizedQuestion,
            fieldType: data.fieldType,
            company: data.company,
            jobUrl: data.jobUrl,
            platform: data.platform,
            frequency: 1,
            lastEncountered: new Date(),
          },
        });
        this.logger.debug(`Recorded new question: "${normalizedQuestion}"`);
      }
    } catch (error) {
      this.logger.error(`Failed to record question: ${error.message}`, error);
    }
  }

  /**
   * Get all unanswered questions for a user
   * Sorted by frequency (most common first)
   */
  async getUnansweredQuestions(userId: string) {
    try {
      return await this.prisma.discoveredQuestion.findMany({
        where: {
          userId,
          answered: false,
        },
        orderBy: {
          frequency: 'desc',
        },
      });
    } catch (error) {
      this.logger.error(
        `Failed to get unanswered questions: ${error.message}`,
        error,
      );
      return [];
    }
  }

  /**
   * Get all discovered questions for a user
   * Sorted by frequency
   */
  async getAllQuestions(userId: string) {
    try {
      return await this.prisma.discoveredQuestion.findMany({
        where: { userId },
        orderBy: [{ answered: 'asc' }, { frequency: 'desc' }],
      });
    } catch (error) {
      this.logger.error(`Failed to get all questions: ${error.message}`, error);
      return [];
    }
  }

  /**
   * Mark a question as answered and optionally store the answer
   */
  async answerQuestion(questionId: string, answer: string) {
    try {
      await this.prisma.discoveredQuestion.update({
        where: { id: questionId },
        data: {
          answered: true,
          suggestedAnswer: answer,
        },
      });
      this.logger.debug(`Marked question ${questionId} as answered`);
    } catch (error) {
      this.logger.error(
        `Failed to answer question ${questionId}: ${error.message}`,
        error,
      );
    }
  }

  /**
   * Get questions for a specific company
   */
  async getCompanyQuestions(userId: string, company: string) {
    try {
      return await this.prisma.discoveredQuestion.findMany({
        where: {
          userId,
          company,
        },
        orderBy: { frequency: 'desc' },
      });
    } catch (error) {
      this.logger.error(
        `Failed to get company questions: ${error.message}`,
        error,
      );
      return [];
    }
  }

  /**
   * Get questions for a specific platform (LinkedIn, Workday, etc.)
   */
  async getPlatformQuestions(userId: string, platform: string) {
    try {
      return await this.prisma.discoveredQuestion.findMany({
        where: {
          userId,
          platform,
          answered: false,
        },
        orderBy: { frequency: 'desc' },
      });
    } catch (error) {
      this.logger.error(
        `Failed to get platform questions: ${error.message}`,
        error,
      );
      return [];
    }
  }

  /**
   * Delete a question (e.g., if it's no longer relevant)
   */
  async deleteQuestion(questionId: string) {
    try {
      await this.prisma.discoveredQuestion.delete({
        where: { id: questionId },
      });
      this.logger.debug(`Deleted question ${questionId}`);
    } catch (error) {
      this.logger.error(
        `Failed to delete question ${questionId}: ${error.message}`,
        error,
      );
    }
  }

  /**
   * Normalize question text for better matching and deduplication using the shared question identity rules.
   */
  private normalizeQuestion(text: string): string {
    return questionIdentity(text, null) || text.trim().toLowerCase().replace(/\s+/g, ' ');
  }
}
