package com.grassland.intelligence.config;

import java.util.Map;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.EnvironmentPostProcessor;
import org.springframework.core.env.ConfigurableEnvironment;
import org.springframework.core.env.MapPropertySource;

/**
 * Set the SDK worker switch before Temporal auto-configuration is evaluated.
 */
public final class IntelligenceRuntimeEnvironment implements EnvironmentPostProcessor {
	@Override
	public void postProcessEnvironment(ConfigurableEnvironment environment, SpringApplication application) {
		var role = IntelligenceRuntimeRole.from(environment);
		if (role != IntelligenceRuntimeRole.COMBINED)
			environment.getPropertySources().addFirst(new MapPropertySource("intelligence-runtime-role",
					Map.of("spring.temporal.start-workers", role == IntelligenceRuntimeRole.WORKER)));
	}
}
