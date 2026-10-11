package com.grassland.edge.proxy;

import java.net.URI;
import java.net.URISyntaxException;
import java.time.Duration;
import com.grassland.http.BoundedProxyClients;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.buffer.DataBuffer;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.server.reactive.ServerHttpRequest;
import org.springframework.stereotype.Component;
import org.springframework.web.reactive.function.BodyInserters;
import org.springframework.web.reactive.function.client.ClientResponse;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * 透明流式代理：按 RouteManifest 选上游，零聚合透传 SSE/Multipart/Range。
 */
@Component
public final class RoutingProxyHandler {
	private final UpstreamResolver resolver;
	private final BoundedProxyClients clients;

	public RoutingProxyHandler(UpstreamResolver resolver, @Value("${edge.proxy.connections:32}") int connections,
			@Value("${edge.proxy.stream-connections:16}") int streamConnections,
			@Value("${edge.proxy.acquire-timeout:PT5S}") Duration acquireTimeout,
			@Value("${edge.proxy.connect-timeout:PT3S}") Duration connectTimeout,
			@Value("${edge.proxy.request-timeout:PT30S}") Duration requestTimeout,
			@Value("${edge.proxy.execution-timeout:PT210S}") Duration executionTimeout,
			@Value("${edge.proxy.stream-idle-timeout:PT5M}") Duration streamIdleTimeout) {
		this.resolver = resolver;
		this.clients = new BoundedProxyClients("edge-proxy", connections, streamConnections, acquireTimeout,
				connectTimeout, requestTimeout, executionTimeout, streamIdleTimeout);
	}

	@jakarta.annotation.PreDestroy
	void close() {
		clients.close();
	}

	public Mono<Void> proxy(ServerWebExchange exchange) {
		ServerHttpRequest request = exchange.getRequest();
		String method = request.getMethod().name();
		String path = request.getURI().getPath();
		URI upstream = resolver.resolve(method, path);
		if (upstream == null) {
			exchange.getResponse().setStatusCode(HttpStatus.NOT_FOUND);
			return exchange.getResponse().setComplete();
		}
		URI target = targetUri(upstream, request.getURI());
		HttpHeaders requestHeaders = ProxyHeaderPolicy.requestHeaders(request.getHeaders(), request.getRemoteAddress());
		Flux<DataBuffer> requestBody = request.getBody();

		var traffic = BoundedProxyClients.traffic(request.getHeaders(), path,
				"intelligence".equals(resolver.resolveUpstreamName(method, path))
						&& (!method.equals("GET") || generatesVideoExport(path)));
		Mono<Void> proxied = clients.client(traffic).method(request.getMethod()).uri(target)
				.headers(headers -> headers.addAll(requestHeaders)).body(BodyInserters.fromDataBuffers(requestBody))
				.exchangeToMono(response -> writeResponse(exchange, response));
		if (traffic == BoundedProxyClients.Traffic.REQUEST)
			proxied = proxied.timeout(clients.requestTimeout());
		return proxied.onErrorResume(error -> unavailable(exchange, error));
	}

	private static boolean generatesVideoExport(String path) {
		// These GET endpoints build and upload archives before returning a download
		// URL.
		return path.startsWith("/api/video-production/tasks/")
				&& (path.endsWith("/export/bundle") || path.endsWith("/export/jianying"));
	}

	private Mono<Void> unavailable(ServerWebExchange exchange, Throwable error) {
		if (exchange.getResponse().isCommitted())
			return Mono.error(error);
		boolean timeout = false;
		for (Throwable cause = error; cause != null; cause = cause.getCause()) {
			if (cause instanceof java.util.concurrent.TimeoutException
					|| cause.getClass().getSimpleName().contains("Timeout"))
				timeout = true;
		}
		var response = exchange.getResponse();
		response.getHeaders().remove(HttpHeaders.CONTENT_LENGTH);
		response.setStatusCode(timeout ? HttpStatus.GATEWAY_TIMEOUT : HttpStatus.SERVICE_UNAVAILABLE);
		response.getHeaders().setContentType(org.springframework.http.MediaType.APPLICATION_JSON);
		String body = "{\"success\":false,\"error\":\"" + (timeout ? "上游响应超时" : "此服务暂时不可用") + "\"}";
		return response.writeWith(
				Mono.just(response.bufferFactory().wrap(body.getBytes(java.nio.charset.StandardCharsets.UTF_8))));
	}

	private Mono<Void> writeResponse(ServerWebExchange exchange, ClientResponse response) {
		exchange.getResponse().setStatusCode(response.statusCode());
		String rateLimit = exchange.getResponse().getHeaders().getFirst("RateLimit-Limit");
		String rateRemaining = exchange.getResponse().getHeaders().getFirst("RateLimit-Remaining");
		String rateReset = exchange.getResponse().getHeaders().getFirst("RateLimit-Reset");
		HttpHeaders responseHeaders = ProxyHeaderPolicy.responseHeaders(response.headers().asHttpHeaders());
		exchange.getResponse().getHeaders().putAll(responseHeaders);
		// 若 BFF 已为跨上游路由族（如视频改编）施加共享配额，则不能被下游独立桶的同名头覆盖。
		restoreRateLimitHeaders(exchange, rateLimit, rateRemaining, rateReset);
		return exchange.getResponse().writeWith(response.bodyToFlux(DataBuffer.class));
	}

	static void restoreRateLimitHeaders(ServerWebExchange exchange, String limit, String remaining, String reset) {
		if (limit == null) {
			return;
		}
		exchange.getResponse().getHeaders().set("RateLimit-Limit", limit);
		exchange.getResponse().getHeaders().set("RateLimit-Remaining", remaining);
		exchange.getResponse().getHeaders().set("RateLimit-Reset", reset);
	}

	/**
	 * 拼上游 URI。**逐字节透传已编码的 path 与 query**。
	 *
	 * <p>
	 * 此处刻意用 {@code URI.create(拼好的字符串)} 而不是多参
	 * {@code URI(scheme, authority, path, query, fragment)}
	 * 构造器：后者把传入的组件当作**未编码文本**再转义一遍，于是入站的 {@code %3A} 会变成 {@code %253A}， 上游解出字面量
	 * {@code %3A}。这曾让通知中心的 keyset 游标（{@code before=...T08%3A59%3A20Z}） 被 identity
	 * 判为非法时间戳返回 400，第二页永远加载不出来（Slice 12 Stage 5 真浏览器 e2e 抓到）。 同理保护 path 里的
	 * {@code %2F}/{@code %20} 等。
	 */
	static URI targetUri(URI upstream, URI incoming) {
		try {
			String path = joinPaths(upstream.getRawPath(), incoming.getRawPath());
			String query = incoming.getRawQuery();
			StringBuilder target = new StringBuilder().append(upstream.getScheme()).append("://")
					.append(upstream.getRawAuthority()).append(path == null ? "" : path);
			if (query != null && !query.isEmpty()) {
				target.append('?').append(query);
			}
			return new URI(target.toString());
		} catch (URISyntaxException error) {
			throw new IllegalArgumentException("Unable to construct upstream URI", error);
		}
	}

	private static String joinPaths(String basePath, String requestPath) {
		if (basePath == null || basePath.isEmpty() || "/".equals(basePath)) {
			return requestPath;
		}
		if (basePath.endsWith("/") && requestPath.startsWith("/")) {
			return basePath.substring(0, basePath.length() - 1) + requestPath;
		}
		if (!basePath.endsWith("/") && !requestPath.startsWith("/")) {
			return basePath + "/" + requestPath;
		}
		return basePath + requestPath;
	}
}
