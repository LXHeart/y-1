package com.grassland.http;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import reactor.core.publisher.Mono;
import reactor.netty.http.server.HttpServer;

class BoundedProxyClientsTest {
	@Test
	void upstreamTimeoutRedirectAndBrokenPostRemainBoundedWithoutReplayingWrites() {
		AtomicInteger writes = new AtomicInteger();
		var server = HttpServer.create().port(0)
				.route(routes -> routes.get("/ok", (req, res) -> res.sendString(Mono.just("ok")))
						.get("/redirect", (req, res) -> res.status(302).header("Location", "/ok").send())
						.get("/slow", (req, res) -> res.sendString(Mono.delay(Duration.ofSeconds(2)).map(x -> "late")))
						.post("/broken", (req, res) -> {
							writes.incrementAndGet();
							res.withConnection(c -> c.dispose());
							return Mono.empty();
						}))
				.bindNow();
		try (var clients = new BoundedProxyClients("proxy-test", 1, 1, Duration.ofMillis(100), Duration.ofSeconds(1),
				Duration.ofMillis(150), Duration.ofSeconds(2), Duration.ofSeconds(2))) {
			String base = "http://127.0.0.1:" + server.port();
			var request = clients.client(BoundedProxyClients.Traffic.REQUEST);
			assertThat(request.get().uri(base + "/ok").retrieve().bodyToMono(String.class).block()).isEqualTo("ok");
			assertThat(request.get().uri(base + "/redirect").exchangeToMono(r -> Mono.just(r.statusCode().value()))
					.block()).isEqualTo(302);
			assertThatThrownBy(() -> request.get().uri(base + "/slow").retrieve().bodyToMono(String.class)
					.block(Duration.ofSeconds(3))).isInstanceOf(RuntimeException.class);
			assertThatThrownBy(() -> clients.client(BoundedProxyClients.Traffic.EXECUTION).post().uri(base + "/broken")
					.bodyValue("one-write").retrieve().bodyToMono(String.class).block(Duration.ofSeconds(3)))
					.isInstanceOf(RuntimeException.class);
			assertThat(writes.get()).isEqualTo(1);
			assertThat(request.get().uri(base + "/ok").retrieve().bodyToMono(String.class).block()).isEqualTo("ok");
			assertThat(clients.requestTimeout()).isEqualTo(Duration.ofMillis(150));
		} finally {
			server.disposeNow();
		}
	}

	@Test
	void streamingTransfersAreSeparatedFromOrdinaryAndExecutionTraffic() {
		HttpHeaders headers = new HttpHeaders();
		assertThat(BoundedProxyClients.traffic(headers, "/api/ai/runs", false))
				.isEqualTo(BoundedProxyClients.Traffic.REQUEST);
		assertThat(BoundedProxyClients.traffic(headers, "/api/ai/runs", true))
				.isEqualTo(BoundedProxyClients.Traffic.EXECUTION);
		headers.set(HttpHeaders.ACCEPT, "text/event-stream");
		assertThat(BoundedProxyClients.traffic(headers, "/api/article-generation/content", true))
				.isEqualTo(BoundedProxyClients.Traffic.STREAM);
		headers.clear();
		headers.set(HttpHeaders.RANGE, "bytes=0-99");
		assertThat(BoundedProxyClients.traffic(headers, "/asset", false)).isEqualTo(BoundedProxyClients.Traffic.STREAM);
		headers.clear();
		headers.set(HttpHeaders.CONTENT_TYPE, "multipart/form-data; boundary=test");
		assertThat(BoundedProxyClients.traffic(headers, "/upload", true)).isEqualTo(BoundedProxyClients.Traffic.STREAM);
		headers.clear();
		for (String path : java.util.List.of("/api/hypit/jobs/1/events", "/api/media/1",
				"/api/bilibili/analysis-media/1", "/file/download", "/stream"))
			assertThat(BoundedProxyClients.traffic(headers, path, false)).isEqualTo(BoundedProxyClients.Traffic.STREAM);
	}
}
