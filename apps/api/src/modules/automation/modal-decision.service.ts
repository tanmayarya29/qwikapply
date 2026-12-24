import { Injectable, Logger } from '@nestjs/common';
import { KnowledgeService } from './knowledge.service';

export interface ModalOption {
  text: string;
  selector: string;
  type?: string; // "primary", "secondary", "default", etc.
  likelyAction?: string;
}

export interface ModalContext {
  title?: string;
  description?: string;
  options: ModalOption[];
  jobUrl?: string;
  platform?: string;
  company?: string;
  isEasyApply?: boolean;
}

@Injectable()
export class ModalDecisionService {
  private readonly logger = new Logger(ModalDecisionService.name);

  constructor(private readonly knowledgeService: KnowledgeService) {}

  /**
   * Make an intelligent decision about which modal action to take
   * Uses learning from previous successful applications
   */
  async decideAction(context: ModalContext): Promise<ModalOption | null> {
    try {
      // Priority 1: Check knowledge base for this specific flow
      const knownAction = await this.checkKnowledge(context);
      if (knownAction) {
        this.logger.debug(
          `Using known action from knowledge base: ${knownAction.text}`,
        );
        return knownAction;
      }

      // Priority 2: Apply intelligence heuristics
      const intelligentAction = this.selectIntelligently(context);
      if (intelligentAction) {
        this.logger.debug(`Selected action using heuristics: ${intelligentAction.text}`);
        return intelligentAction;
      }

      // Priority 3: Fallback to default/primary button
      return this.selectDefault(context);
    } catch (error) {
      this.logger.error(`Error deciding modal action: ${error.message}`, error);
      return null;
    }
  }

  /**
   * Check if we have prior knowledge about this modal/platform combination
   */
  private async checkKnowledge(context: ModalContext): Promise<ModalOption | null> {
    try {
      // For now, return null - this would integrate with KnowledgeService
      // to check if we've seen this modal pattern before
      return null;
    } catch (error) {
      this.logger.error(`Failed to check knowledge: ${error.message}`, error);
      return null;
    }
  }

  /**
   * Intelligently select the best action based on heuristics
   * Preference: "Autofill with Resume" > "Apply" > "Continue" > "Start"
   */
  private selectIntelligently(context: ModalContext): ModalOption | null {
    const preferences = [
      // Top preference: Autofill options (intelligent, fast)
      /autofill/i,
      /resume/i,
      /prefilled/i,

      // Secondary: Standard apply flow
      /apply/i,
      /continue/i,
      /start/i,

      // Avoid these unless necessary
      /manual/i,
      /later/i,
      /skip/i,
    ];

    for (const pattern of preferences) {
      const match = context.options.find((opt) =>
        pattern.test(opt.text || ''),
      );
      if (match) {
        this.logger.debug(
          `Matched option "${match.text}" with pattern ${pattern}`,
        );
        return match;
      }
    }

    return null;
  }

  /**
   * Select the default/primary button as last resort
   */
  private selectDefault(context: ModalContext): ModalOption | null {
    // Prefer buttons marked as primary/default
    const primary = context.options.find(
      (opt) => opt.type === 'primary' || opt.type === 'default',
    );
    if (primary) {
      return primary;
    }

    // Fall back to first option
    if (context.options.length > 0) {
      return context.options[0];
    }

    return null;
  }

  /**
   * Analyze modal title/description to infer context
   */
  analyzeModalContext(html: string): string {
    // Simple heuristics to detect modal type
    const textContent = html.toLowerCase();

    if (/autofill|resume|prefill/i.test(textContent)) {
      return 'autofill_prompt';
    }
    if (/confirmation|confirm|sure/i.test(textContent)) {
      return 'confirmation';
    }
    if (/continue|next|start/i.test(textContent)) {
      return 'progress';
    }
    if (/warning|error|alert/i.test(textContent)) {
      return 'warning';
    }
    if (/question|ask|survey/i.test(textContent)) {
      return 'survey';
    }

    return 'unknown';
  }

  /**
   * Extract modal title from HTML
   */
  extractModalTitle(html: string): string | null {
    // Look for common modal title patterns
    const patterns = [
      /<h1[^>]*>([^<]+)<\/h1>/i,
      /<h2[^>]*>([^<]+)<\/h2>/i,
      /<[^>]*class="[^"]*modal[^"]*title[^"]*"[^>]*>([^<]+)</i,
      /<[^>]*class="[^"]*title[^"]*"[^>]*>([^<]+)</i,
    ];

    for (const pattern of patterns) {
      const match = html.match(pattern);
      if (match && match[1]) {
        return match[1].trim();
      }
    }

    return null;
  }

  /**
   * Extract modal options (buttons) from HTML
   */
  extractModalOptions(html: string): ModalOption[] {
    const options: ModalOption[] = [];

    // Look for button elements
    const buttonPattern = /<button[^>]*id="([^"]*)"[^>]*>([^<]+)<\/button>/gi;
    let match;

    while ((match = buttonPattern.exec(html)) !== null) {
      const [, selector, text] = match;
      options.push({
        text: text.trim(),
        selector,
      });
    }

    // Also look for role="button" elements (React components)
    const roleButtonPattern =
      /<[^>]*role="button"[^>]*(?:data-testid="([^"]*)")?[^>]*>([^<]+)<\//gi;
    while ((match = roleButtonPattern.exec(html)) !== null) {
      const [, selector, text] = match;
      if (text && text.trim()) {
        options.push({
          text: text.trim(),
          selector: selector || `role-button-${options.length}`,
        });
      }
    }

    return options;
  }

  /**
   * Determine if modal should be skipped or if action is risky
   */
  isRiskyAction(option: ModalOption): boolean {
    const riskyPatterns = [
      /cancel/i,
      /reject/i,
      /decline/i,
      /delete/i,
      /stop/i,
      /quit/i,
    ];

    return riskyPatterns.some((pattern) => pattern.test(option.text || ''));
  }

  /**
   * Record the modal decision outcome for future learning
   */
  recordOutcome(
    platform: string,
    modalTitle: string,
    selectedOption: ModalOption,
    success: boolean,
  ) {
    this.logger.debug(
      `Modal decision outcome - Platform: ${platform}, Title: ${modalTitle}, ` +
        `Selected: "${selectedOption.text}", Success: ${success}`,
    );
    // This would be extended to record in knowledge base for learning
  }
}
