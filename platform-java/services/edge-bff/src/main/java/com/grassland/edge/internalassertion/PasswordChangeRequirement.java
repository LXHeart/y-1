package com.grassland.edge.internalassertion;

import org.springframework.http.HttpStatus;
import org.springframework.r2dbc.core.DatabaseClient;
import org.springframework.web.server.ResponseStatusException;
import reactor.core.publisher.Mono;

/**
 * Shared security decision: an absent flag is allowed; an unreadable flag is
 * never authorization.
 */
final class PasswordChangeRequirement {
	private PasswordChangeRequirement() {
	}

	static Mono<Boolean> load(DatabaseClient db, String accountId) {
		return db.sql("SELECT must_change_password FROM account_flag WHERE account_id = CAST(:id AS uuid)")
				.bind("id", accountId).map(row -> Boolean.TRUE.equals(row.get("must_change_password", Boolean.class)))
				.one().defaultIfEmpty(false)
				.onErrorMap(error -> new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "身份安全状态暂时无法确认，请稍后重试",
						error));
	}
}
