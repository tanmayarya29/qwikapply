import { Logger } from '@nestjs/common';
import { LlmService } from '../../llm/llm.service';
import { LlmError, LlmMessage, LlmPart, LlmTask, LlmToolDef, RouteEntry } from '../../llm/llm.types';

/**
 * Result of a single agent execution cycle.
 */
export interface AgentResult {
  success: boolean;
  output: any;
  reasoning: string;
  toolsUsed: string[];
  iterations: number;
  error?: string;
  /** What was thrown, so that callers can tell a limit that passes from a real failure. */
  cause?: unknown;
}

/**
 * Per-run context. `userId` is always the authenticated user and is the only
 * source of tenancy for tools: tools must read it from here, never from
 * model-supplied arguments. Tools may write results back onto the context
 * (e.g. `ctx.savedResumeId`) for the caller to read after the run.
 */
export type AgentRunContext = { userId: string; [k: string]: unknown };

/**
 * A tool that an agent can use during its ReAct loop.
 */
export interface AgentTool {
  declaration: LlmToolDef;
  execute: (args: Record<string, any>) => Promise<any>;
}

/**
 * Abstract base class for all ReAct agents.
 *
 * Implements the Think -> Act -> Observe loop:
 * 1. THINK: Agent reasons about the current state
 * 2. ACT: Agent selects and calls a tool
 * 3. OBSERVE: Agent processes the tool result
 * 4. Repeat until done or max iterations reached
 *
 * Agents are singletons: keep no per-run state on `this`.
 */
export abstract class BaseAgent {
  protected readonly logger: Logger;
  protected readonly MAX_ITERATIONS = 10;

  /** LLM task used for routing/model selection. */
  protected abstract task: LlmTask;

  constructor(
    protected readonly llm: LlmService,
    protected readonly agentName: string,
  ) {
    this.logger = new Logger(`Agent:${agentName}`);
  }

  /** System prompt defining the agent's role and behavior. */
  protected abstract getSystemPrompt(): string;

  /** Tools available to this agent for one run. Tools close over `ctx`. */
  protected abstract getTools(ctx: AgentRunContext): AgentTool[];

  /**
   * Run the ReAct loop for a given task.
   */
  async run(taskDescription: string, ctx: AgentRunContext): Promise<AgentResult> {
    if (!ctx || typeof ctx.userId !== 'string' || !ctx.userId) {
      throw new Error('AgentRunContext.userId is required');
    }
    this.logger.log(`Starting task: ${taskDescription.substring(0, 80)}...`);

    const tools = this.getTools(ctx);
    const toolMap = new Map(tools.map((t) => [t.declaration.name, t]));
    const declarations = tools.map((t) => t.declaration);
    const toolsUsed: string[] = [];
    const system = this.getSystemPrompt();

    let messages: LlmMessage[] = [
      {
        role: 'user',
        parts: [{
          type: 'text',
          text: `TASK: ${taskDescription}\n\nCONTEXT:\n${JSON.stringify(ctx, null, 2)}`,
        }],
      },
    ];

    let lastText = '';
    // Pin the run to the provider/model that answered first so provider-native state stays valid.
    let pin: RouteEntry | undefined;

    for (let i = 0; i < this.MAX_ITERATIONS; i++) {
      this.logger.debug(`Iteration ${i + 1}/${this.MAX_ITERATIONS}`);

      try {
        const request = () => ({
          task: this.task,
          system,
          messages,
          tools: declarations.length > 0 ? declarations : undefined,
          userId: ctx.userId,
          // Agents write long answers in the background, such as a whole tailored resume.
          minTimeoutMs: 180_000,
        });

        let response;
        try {
          response = await this.llm.generate(request(), { pin });
        } catch (err) {
          if (!pin || !(err instanceof LlmError)) throw err;
          // Pinned provider failed hard: drop provider-native state and fail over using the neutral history.
          this.logger.warn(`Pinned ${pin.provider}:${pin.model} failed (${err.kind}); failing over`);
          messages = messages.map(({ providerState: _drop, ...rest }) => rest);
          pin = undefined;
          response = await this.llm.generate(request());
        }
        pin = { provider: response.provider, model: response.model };

        // If the model returned text without tool calls, it's done reasoning
        if (response.toolCalls.length === 0) {
          lastText = response.text;
          this.logger.log(`Completed in ${i + 1} iterations`);

          return {
            success: true,
            output: this.parseOutput(lastText),
            reasoning: lastText,
            toolsUsed,
            iterations: i + 1,
          };
        }

        // Process each tool call
        const resultParts: LlmPart[] = [];
        for (const call of response.toolCalls) {
          const tool = toolMap.get(call.name);
          if (!tool) {
            this.logger.warn(`Unknown tool: ${call.name}`);
            resultParts.push({
              type: 'tool_result', callId: call.id, name: call.name,
              result: { error: `Unknown tool: ${call.name}` }, isError: true,
            });
            continue;
          }

          toolsUsed.push(call.name);
          this.logger.debug(`Calling tool: ${call.name}`); // never the arguments: they hold resume text

          try {
            const result = await tool.execute(call.args);
            resultParts.push({ type: 'tool_result', callId: call.id, name: call.name, result });
          } catch (err: any) {
            this.logger.error(`Tool ${call.name} failed: ${err.message}`);
            resultParts.push({
              type: 'tool_result', callId: call.id, name: call.name,
              result: { error: err.message }, isError: true,
            });
          }
        }

        // Model turn (with provider-native state) then ONE user message with all tool results
        messages.push(response.assistantMessage);
        messages.push({ role: 'user', parts: resultParts });
      } catch (err: any) {
        this.logger.error(`Iteration ${i + 1} failed: ${err.message}`);
        return {
          success: false,
          output: null,
          reasoning: lastText,
          toolsUsed,
          iterations: i + 1,
          error: err.message,
          cause: err,
        };
      }
    }

    this.logger.warn('Max iterations reached');
    return {
      success: false,
      output: null,
      reasoning: lastText,
      toolsUsed,
      iterations: this.MAX_ITERATIONS,
      error: 'Max iterations reached without completion',
    };
  }

  /**
   * Parse the final text output into structured data.
   * Override in subclasses for custom parsing.
   */
  protected parseOutput(text: string): any {
    // Try JSON parsing first
    try {
      const cleaned = text.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
      return JSON.parse(cleaned);
    } catch {
      return text;
    }
  }
}
