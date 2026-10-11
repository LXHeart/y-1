package com.grassland.edge.proxy;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.net.URI;
import java.time.Duration;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.http.server.reactive.ReactorHttpHandlerAdapter;
import org.springframework.test.web.reactive.server.WebTestClient;
import org.springframework.web.server.adapter.WebHttpHandlerBuilder;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.netty.DisposableServer;
import reactor.netty.http.server.HttpServer;

class ProxyFailureIsolationTest {
	@Test
	void archiveGenerationGetsExecutionBudgetWhileOrdinaryGetKeepsItsDeadline() {
		var upstream = HttpServer.create().port(0)
				.handle((req, res) -> res.sendString(Mono.delay(Duration.ofMillis(800)).map(n -> "ready"))).bindNow();
		var resolver = mock(UpstreamResolver.class);
		when(resolver.resolve(anyString(), anyString())).thenReturn(URI.create("http://127.0.0.1:" + upstream.port()));
		when(resolver.resolveUpstreamName(anyString(), anyString())).thenReturn("intelligence");
		var handler = handler(resolver);
		var proxy = proxy(handler);
		try {
			var client = client(proxy);
			for (String kind : java.util.List.of("bundle", "jianying")) {
				client.get().uri("/api/video-production/tasks/1/export/" + kind).exchange().expectStatus().isOk()
						.expectBody(String.class).isEqualTo("ready");
			}
			client.get().uri("/api/video-production/tasks/1").exchange().expectStatus().isEqualTo(504);
		} finally {
			proxy.disposeNow();
			handler.close();
			upstream.disposeNow();
		}
	}

	@Test
	void unavailableAndSlowUpstreamsDoNotBlockHealthyRoutesOrReplayWrites() {
		AtomicInteger writes = new AtomicInteger();
		DisposableServer healthy = HttpServer.create().port(0)
				.handle((req, res) -> res.sendString(Mono.just("healthy"))).bindNow();
		DisposableServer failing = HttpServer.create().port(0).handle((req, res) -> {
			if (req.uri().contains("slow"))
				return Mono.never();
			writes.incrementAndGet();
			return req.receive().then(Mono.fromRunnable(() -> res.withConnection(c -> c.dispose())));
		}).bindNow();
		var resolver = mock(UpstreamResolver.class);
		when(resolver.resolve(anyString(), anyString())).thenAnswer(call -> URI.create("http://127.0.0.1:"
				+ (call.<String>getArgument(1).contains("healthy") ? healthy.port() : failing.port())));
		var handler = handler(resolver);
		DisposableServer proxy = proxy(handler);
		try {
			var client = client(proxy);
			client.get().uri("/slow").exchange().expectStatus().isEqualTo(504);
			client.get().uri("/healthy").exchange().expectStatus().isOk().expectBody(String.class).isEqualTo("healthy");
			client.post().uri("/write").bodyValue("side effect").exchange().expectStatus().isEqualTo(503);
			assertThat(writes.get()).isEqualTo(1);
			failing.disposeNow();
			client.get().uri("/unavailable").exchange().expectStatus().isEqualTo(503);
			client.get().uri("/healthy").exchange().expectStatus().isOk();
		} finally {
			proxy.disposeNow();
			handler.close();
			healthy.disposeNow();
			failing.disposeNow();
		}
	}

	@Test
	void streamingOutlivesOrdinaryDeadlineAndHasItsOwnBoundedConnectionPool() {
		DisposableServer upstream = HttpServer.create().port(0).handle((req, res) -> {
			if (req.uri().contains("events"))
				return res.header("Content-Type", "text/event-stream")
						.sendString(Flux.interval(Duration.ofMillis(100)).take(12).map(n -> "data: " + n + "\n\n"));
			return res.sendString(Mono.just("ordinary"));
		}).bindNow();
		var resolver = mock(UpstreamResolver.class);
		when(resolver.resolve(anyString(), anyString())).thenReturn(URI.create("http://127.0.0.1:" + upstream.port()));
		var handler = handler(resolver);
		DisposableServer proxy = proxy(handler);
		var client = client(proxy);
		var stream = client.get().uri("/events").accept(MediaType.TEXT_EVENT_STREAM).exchange().expectStatus().isOk()
				.returnResult(String.class).getResponseBody().collectList().toFuture();
		try {
			client.get().uri("/ordinary").exchange().expectStatus().isOk().expectBody(String.class)
					.isEqualTo("ordinary");
			client.get().uri("/events").accept(MediaType.TEXT_EVENT_STREAM).exchange().expectStatus().isEqualTo(504);
			assertThat(stream.join()).hasSize(12);
		} finally {
			stream.cancel(true);
			proxy.disposeNow();
			handler.close();
			upstream.disposeNow();
		}
	}

	private static RoutingProxyHandler handler(UpstreamResolver resolver) {
		return new RoutingProxyHandler(resolver, 1, 1, Duration.ofMillis(150), Duration.ofMillis(500),
				Duration.ofMillis(500), Duration.ofSeconds(2), Duration.ofSeconds(2));
	}
	private static DisposableServer proxy(RoutingProxyHandler handler) {
		return HttpServer.create().port(0)
				.handle(new ReactorHttpHandlerAdapter(WebHttpHandlerBuilder.webHandler(handler::proxy).build()))
				.bindNow();
	}
	private static WebTestClient client(DisposableServer server) {
		return WebTestClient.bindToServer().baseUrl("http://127.0.0.1:" + server.port())
				.responseTimeout(Duration.ofSeconds(5)).build();
	}
}
