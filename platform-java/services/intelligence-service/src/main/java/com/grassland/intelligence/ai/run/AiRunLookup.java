package com.grassland.intelligence.ai.run;

import java.util.UUID;
import org.springframework.stereotype.Service;
import reactor.core.publisher.Mono;

/** Read-only execution status boundary for content and video orchestration. */
@Service
public class AiRunLookup {
	private final AiRunRepository runs;

	public AiRunLookup(AiRunRepository runs) {
		this.runs = runs;
	}

	/** Internal workers reconcile the run attached to their persisted job. */
	public Mono<AiRun> findExecution(UUID runId) {
		return runs.findById(runId);
	}

	/** User-driven retries must also match the owner of the original operation. */
	public Mono<AiRun> findOwnedOperation(UUID operationId, String accountId) {
		return runs.findByOperationIdAndOwner(operationId, accountId);
	}
}
