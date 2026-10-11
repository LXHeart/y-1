package com.grassland.intelligence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.grassland.intelligence.mediaplatform.MediaProcessRunner;
import io.temporal.worker.WorkerFactory;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.scheduling.annotation.ScheduledAnnotationBeanPostProcessor;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.reactive.server.WebTestClient;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * Two real Boot HTTP servers, shared PostgreSQL and Redis replay protection.
 */
@Testcontainers
@DirtiesContext
@TestPropertySource(properties = {"intelligence.runtime.role=worker",
		"identity-assertion.replay-protection.enabled=true"})
class RuntimeIsolationIT extends IntelligenceItSupport {
	@Container
	static final GenericContainer<?> REDIS = new GenericContainer<>("redis:7-alpine").withExposedPorts(6379);

	@DynamicPropertySource
	static void replay(DynamicPropertyRegistry registry) {
		registry.add("identity-assertion.replay-protection.redis-url", RuntimeIsolationIT::redisUrl);
	}

	static String redisUrl() {
		return "redis://" + REDIS.getHost() + ":" + REDIS.getMappedPort(6379);
	}

	@Autowired
	ConfigurableApplicationContext worker;

	@Test
	void apiNeverStartsBusinessWorkersAndForwardingConsumesAssertionOnlyAtWorker() {
		Map<String, String> properties = new LinkedHashMap<>();
		props((name, value) -> properties.put(name, String.valueOf(value.get())));
		properties.put("server.port", "0");
		properties.put("intelligence.runtime.role", "api");
		properties.put("intelligence.worker.url", "http://127.0.0.1:" + port);
		properties.put("DATABASE_MIGRATION_MODE", "validate");
		properties.put("identity-assertion.replay-protection.enabled", "true");
		properties.put("identity-assertion.replay-protection.redis-url", redisUrl());
		String[] args = properties.entrySet().stream().map(e -> "--" + e.getKey() + "=" + e.getValue())
				.toArray(String[]::new);
		try (var api = new SpringApplicationBuilder(IntelligenceServiceApplication.class).run(args)) {
			assertThat(api.getEnvironment().getProperty("spring.temporal.start-workers")).isEqualTo("false");
			assertThat(worker.getEnvironment().getProperty("spring.temporal.start-workers")).isEqualTo("true");
			assertThat(worker.getBeansOfType(WorkerFactory.class).values()).isNotEmpty()
					.allMatch(WorkerFactory::isStarted);
			assertThat(api.getBeansOfType(WorkerFactory.class).values()).isNotEmpty()
					.noneMatch(WorkerFactory::isStarted);
			var schedules = api.getBean(ScheduledAnnotationBeanPostProcessor.class).getScheduledTasks();
			assertThat(schedules).hasSize(1);
			assertThat(schedules.iterator().next().getTask().getRunnable().toString())
					.contains("TrustedOriginRefreshWorker");
			assertThat(worker.getBean(ScheduledAnnotationBeanPostProcessor.class).getScheduledTasks().size())
					.isGreaterThan(10);
			assertThatThrownBy(() -> api.getBean(MediaProcessRunner.class).ffmpeg(java.util.List.of("-version")))
					.isInstanceOf(IllegalStateException.class);

			var client = WebTestClient.bindToServer()
					.baseUrl("http://127.0.0.1:" + api.getEnvironment().getProperty("local.server.port"))
					.responseTimeout(Duration.ofSeconds(15)).build();
			String account = "10900000-0000-0000-0000-000000000001";
			String assertion = sign(account, "merchant");
			// Empty text uses the real authenticated safety controller without an external
			// model call.
			client.post().uri("/api/content-safety/check").header("X-Grassland-Identity", assertion)
					.bodyValue(Map.of("text", "")).exchange().expectStatus().isOk().expectBody().jsonPath("$.success")
					.isEqualTo(true);
			client.post().uri("/api/content-safety/check").header("X-Grassland-Identity", assertion)
					.bodyValue(Map.of("text", "")).exchange().expectStatus().isUnauthorized();
			client.post().uri("/api/content-safety/check").bodyValue(Map.of("text", "")).exchange().expectStatus()
					.isUnauthorized();
			client.get().uri("/api/ai/runs").header("X-Grassland-Identity", sign(account, "merchant")).exchange()
					.expectStatus().isOk();
		}
	}
}
