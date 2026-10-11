package com.grassland.intelligence.config;

import com.grassland.http.BoundedProxyClients;
import com.grassland.http.ProxyHeaders;
import java.net.URI;
import java.time.Duration;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.core.env.Environment;
import org.springframework.core.io.buffer.DataBuffer;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.reactive.function.BodyInserters;
import org.springframework.web.server.ServerWebExchange;
import org.springframework.web.server.WebFilter;
import org.springframework.web.server.WebFilterChain;
import reactor.core.publisher.Mono;

/**
 * Streaming execution hop. The final Worker validates the original one-use
 * signed assertion exactly once.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public final class IntelligenceExecutionProxy implements WebFilter {
	private final IntelligenceRuntimeRole role;
	private final IntelligenceExecutionRoutes routes;
	private final URI worker;
	private final BoundedProxyClients clients;

	public IntelligenceExecutionProxy(Environment env, IntelligenceExecutionRoutes routes) {
		this.role = IntelligenceRuntimeRole.from(env);
		this.routes = routes;
		if (role == IntelligenceRuntimeRole.API) {
			worker = URI.create(env.getRequiredProperty("intelligence.worker.url"));
			if (!("http".equals(worker.getScheme()) || "https".equals(worker.getScheme())) || worker.getHost() == null
					|| worker.getUserInfo() != null || worker.getRawQuery() != null || worker.getRawFragment() != null
					|| worker.getPath() != null && !java.util.Set.of("", "/").contains(worker.getPath()))
				throw new IllegalArgumentException("intelligence.worker.url must be an internal HTTP origin");
			clients = new BoundedProxyClients("intelligence-worker-hop", 16,
					env.getProperty("intelligence.worker.connections", Integer.class, 8), Duration.ofSeconds(5),
					Duration.ofSeconds(3), Duration.ofSeconds(30), Duration.ofSeconds(210), Duration.ofMinutes(5));
		} else {
			worker = null;
			clients = null;
		}
	}

	@Override
	public Mono<Void> filter(ServerWebExchange exchange, WebFilterChain chain) {
		var request = exchange.getRequest();
		if (role != IntelligenceRuntimeRole.API
				|| !routes.execution(request.getMethod().name(), request.getURI().getPath()))
			return chain.filter(exchange);
		String query = request.getURI().getRawQuery();
		URI target = URI.create(worker.getScheme() + "://" + worker.getRawAuthority() + request.getURI().getRawPath()
				+ (query == null ? "" : "?" + query));
		var traffic = BoundedProxyClients.traffic(request.getHeaders(), request.getURI().getPath(), true);
		return clients.client(traffic).method(request.getMethod()).uri(target)
				.headers(headers -> headers
						.addAll(ProxyHeaders.requestHeaders(request.getHeaders(), request.getRemoteAddress())))
				.body(BodyInserters.fromDataBuffers(request.getBody())).exchangeToMono(response -> {
					exchange.getResponse().setStatusCode(response.statusCode());
					exchange.getResponse().getHeaders()
							.putAll(ProxyHeaders.responseHeaders(response.headers().asHttpHeaders()));
					return exchange.getResponse().writeWith(response.bodyToFlux(DataBuffer.class));
				}).onErrorResume(error -> {
					if (exchange.getResponse().isCommitted())
						return Mono.error(error);
					var response = exchange.getResponse();
					response.getHeaders().remove(HttpHeaders.CONTENT_LENGTH);
					response.setStatusCode(HttpStatus.SERVICE_UNAVAILABLE);
					response.getHeaders().setContentType(MediaType.APPLICATION_JSON);
					byte[] body = "{\"success\":false,\"error\":\"创作执行服务暂时不可用\"}"
							.getBytes(java.nio.charset.StandardCharsets.UTF_8);
					return response.writeWith(Mono.just(response.bufferFactory().wrap(body)));
				});
	}

	@jakarta.annotation.PreDestroy
	void close() {
		if (clients != null)
			clients.close();
	}
}
