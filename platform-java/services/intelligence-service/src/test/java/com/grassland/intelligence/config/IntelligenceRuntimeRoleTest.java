package com.grassland.intelligence.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.boot.SpringApplication;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.scheduling.annotation.ScheduledAnnotationBeanPostProcessor;

class IntelligenceRuntimeRoleTest {
	static class BusinessJob {
		final AtomicInteger calls = new AtomicInteger();
		@Scheduled(fixedDelay = 10)
		public void execute() {
			calls.incrementAndGet();
		}
	}

	@Test
	void apiDoesNotRegisterBusinessSchedulesWhileWorkerDoes() {
		for (String role : new String[]{"api", "worker", "combined"}) {
			try (var context = new AnnotationConfigApplicationContext()) {
				context.setEnvironment(new MockEnvironment().withProperty("intelligence.runtime.role", role));
				context.register(IntelligenceSchedulingConfig.class, BusinessJob.class);
				context.refresh();
				var scheduled = context.getBean(ScheduledAnnotationBeanPostProcessor.class).getScheduledTasks();
				assertThat(scheduled).hasSize(role.equals("api") ? 0 : 1);
			}
		}
		assertThat(IntelligenceSchedulingConfig.allows(IntelligenceRuntimeRole.API,
				"com.grassland.intelligence.ai.controlplane.TrustedOriginRefreshWorker")).isTrue();
	}

	@Test
	void runtimeRoleControlsTemporalWorkerStartBeforeAutoConfiguration() {
		for (String role : new String[]{"api", "worker"}) {
			var env = new MockEnvironment().withProperty("intelligence.runtime.role", role)
					.withProperty("spring.temporal.start-workers", "true");
			new IntelligenceRuntimeEnvironment().postProcessEnvironment(env, new SpringApplication());
			assertThat(env.getProperty("spring.temporal.start-workers", Boolean.class))
					.isEqualTo(role.equals("worker"));
		}
	}

	@Test
	void apiCannotLaunchFfmpegAndRoleConfigurationFailsClosed() {
		var env = new MockEnvironment().withProperty("intelligence.runtime.role", "api");
		var process = new com.grassland.intelligence.mediaplatform.MediaProcessRunner(env);
		assertThatThrownBy(() -> process.ffmpeg(java.util.List.of("-version")))
				.isInstanceOf(IllegalStateException.class).hasMessageContaining("intelligence-worker");
		assertThatThrownBy(() -> IntelligenceRuntimeRole.from(env.withProperty("intelligence.runtime.role", "typo")))
				.isInstanceOf(IllegalArgumentException.class);
	}
}
