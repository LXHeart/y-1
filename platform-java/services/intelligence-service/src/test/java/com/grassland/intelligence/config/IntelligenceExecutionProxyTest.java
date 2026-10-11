package com.grassland.intelligence.config;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.springframework.http.server.reactive.ReactorHttpHandlerAdapter;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.test.web.reactive.server.WebTestClient;
import org.springframework.web.server.adapter.WebHttpHandlerBuilder;
import reactor.core.publisher.Mono;
import reactor.netty.http.server.HttpServer;

class IntelligenceExecutionProxyTest {
	@Test
	void expensiveAndSessionBoundRoutesAreForwardedWhileStatusQueriesStayOnApi() throws Exception {
		var routes = new IntelligenceExecutionRoutes();
		assertThat(routes.execution("PATCH", "/api/video-production/storyboards/1/sources")).isTrue();
		for (String path : java.util.List.of("/api/ai/runs", "/api/article-generation/content",
				"/api/guest-trial/image-review", "/api/content-safety/fix", "/internal/content-safety/submission-check",
				"/api/creation-studio/render-previews", "/api/creation-drafts/1/exports", "/api/speech/transcriptions",
				"/api/media/1/confirm", "/api/video-production/tasks/1/compose", "/api/hypit/projects/1/export",
				"/internal/hypit/media-segments/bind"))
			assertThat(routes.execution("POST", path)).as(path).isTrue();
		for (String path : java.util.List.of("/api/douyin/session/poll", "/api/bilibili/analysis-media/1",
				"/api/video-production/tasks/1/export/bundle"))
			assertThat(routes.execution("GET", path)).as(path).isTrue();
		for (String path : java.util.List.of("/api/ai/runs", "/api/guest-trial/quota",
				"/api/creation-studio/visual-jobs/1", "/api/video-production/tasks/1"))
			assertThat(routes.execution("GET", path)).as(path).isFalse();
	}

	@Test
	void executionIsForwardedOnceWithOriginalAssertionAndQueriesSurviveWorkerFailure() throws Exception {
		var calls = new AtomicInteger();
		var assertion = new AtomicReference<String>();
		var receivedUri = new AtomicReference<String>();
		var workerConnections = new io.netty.channel.group.DefaultChannelGroup(
				io.netty.util.concurrent.ImmediateEventExecutor.INSTANCE);
		var worker = HttpServer.create().port(0).doOnConnection(c -> workerConnections.add(c.channel()))
				.handle((req, res) -> {
					calls.incrementAndGet();
					assertion.set(req.requestHeaders().get("X-Grassland-Identity"));
					receivedUri.set(req.uri());
					return res.header("Content-Type", "application/octet-stream").send(req.receive().retain());
				}).bindNow();
		var env = new MockEnvironment().withProperty("intelligence.runtime.role", "api")
				.withProperty("intelligence.worker.url", "http://127.0.0.1:" + worker.port());
		var filter = new IntelligenceExecutionProxy(env, new IntelligenceExecutionRoutes());
		var handler = WebHttpHandlerBuilder
				.webHandler(exchange -> exchange.getResponse()
						.writeWith(Mono.just(exchange.getResponse().bufferFactory().wrap("api-query".getBytes()))))
				.filter(filter).build();
		var api = HttpServer.create().port(0).handle(new ReactorHttpHandlerAdapter(handler)).bindNow();
		var client = WebTestClient.bindToServer().baseUrl("http://127.0.0.1:" + api.port())
				.responseTimeout(Duration.ofSeconds(5)).build();
		try {
			byte[] body = "--boundary\r\nbinary-data\u0000\r\n--boundary--".getBytes();
			client.post()
					.uri(java.net.URI
							.create("http://127.0.0.1:" + api.port() + "/api/image-analysis/analyze?source=a%2Fb"))
					.header("X-Grassland-Identity", "original-one-use-assertion")
					.header("Content-Type", "multipart/form-data; boundary=boundary").bodyValue(body).exchange()
					.expectStatus().isOk().expectBody(byte[].class).isEqualTo(body);
			assertThat(calls.get()).isEqualTo(1);
			assertThat(assertion.get()).isEqualTo("original-one-use-assertion");
			assertThat(receivedUri.get()).endsWith("source=a%2Fb");
			client.patch().uri("/api/video-production/storyboards/1/sources").bodyValue("probe-media").exchange()
					.expectStatus().isOk().expectBody(String.class).isEqualTo("probe-media");
			client.post().uri("/api/media/1/confirm").bodyValue("moderate-media").exchange().expectStatus().isOk()
					.expectBody(String.class).isEqualTo("moderate-media");
			assertThat(calls.get()).isEqualTo(3);
			client.get().uri("/api/video-production/tasks").exchange().expectStatus().isOk().expectBody(String.class)
					.isEqualTo("api-query");
			worker.disposeNow();
			// Closing the listener alone leaves established keep-alive connections serving
			// requests.
			workerConnections.close().awaitUninterruptibly();
			client.post().uri("/api/ai/runs").bodyValue("{}").exchange().expectStatus().isEqualTo(503);
			client.get().uri("/api/video-production/tasks").exchange().expectStatus().isOk().expectBody(String.class)
					.isEqualTo("api-query");
		} finally {
			api.disposeNow();
			worker.disposeNow();
			workerConnections.close().awaitUninterruptibly();
			filter.close();
		}
	}
}
