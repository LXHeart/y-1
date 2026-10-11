package com.grassland.intelligence.config;

import org.springframework.core.env.Environment;

/** A deployment role, independent of the domain/module ownership. */
public enum IntelligenceRuntimeRole {
	COMBINED, API, WORKER;

	public static IntelligenceRuntimeRole from(Environment env) {
		try {
			return valueOf(env.getProperty("intelligence.runtime.role", "combined").toUpperCase(java.util.Locale.ROOT));
		} catch (IllegalArgumentException error) {
			throw new IllegalArgumentException("intelligence.runtime.role must be combined, api or worker");
		}
	}

	public void requireExecution() {
		if (this == API)
			throw new IllegalStateException("Heavy execution must run in intelligence-worker");
	}
}
