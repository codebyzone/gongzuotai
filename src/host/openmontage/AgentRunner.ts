import type { BridgeEvent } from '../../shared/openmontage/protocol'
import type { StageAgentContext } from './StageContext'

export interface StageRunInput {
  projectId: string
  runId: string
  stage: string
  expectedRevision: number
  pipelineHash: string
  checkpointRef?: string
  approvalToken?: string
  budgetReservationId?: string
  context?: StageAgentContext
}

export type StageOutcome =
  | { type: 'completed'; checkpointRef: string }
  | { type: 'awaiting_approval'; checkpointRef: string }
  | { type: 'needs_reconciliation'; reason: string }
  | { type: 'failed'; code: string; retryable: boolean }

export interface AgentRunner {
  probe(): Promise<{ available: boolean; reason?: string }>
  runStage(
    input: StageRunInput,
    signal: AbortSignal,
    onEvent: (event: BridgeEvent) => void,
  ): Promise<StageOutcome>
}

export class AgentRunnerError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable = false,
  ) {
    super(message)
    this.name = 'AgentRunnerError'
  }
}

const DEFAULT_UNAVAILABLE_REASON = '尚未配置 OpenMontage Agent Runner，无法执行真实阶段。'

/** Honest placeholder used until a real agent runner implementation is configured. */
export class UnavailableAgentRunner implements AgentRunner {
  constructor(private readonly reason: string = DEFAULT_UNAVAILABLE_REASON) {}

  async probe(): Promise<{ available: boolean; reason?: string }> {
    return { available: false, reason: this.reason }
  }

  async runStage(_input: StageRunInput, _signal: AbortSignal): Promise<StageOutcome> {
    throw new AgentRunnerError('AGENT_UNAVAILABLE', this.reason, false)
  }
}
