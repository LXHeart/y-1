package com.grassland.http;

import io.netty.channel.ChannelOption;
import java.time.Duration;
import java.util.EnumMap;
import java.util.Map;
import org.springframework.http.HttpHeaders;
import org.springframework.http.client.reactive.ReactorClientHttpConnector;
import org.springframework.web.reactive.function.client.WebClient;
import reactor.netty.http.client.HttpClient;
import reactor.netty.resources.ConnectionProvider;

/**
 * Separate bounded pools for ordinary requests and long-lived
 * streams/transfers. No transport retries.
 */
public final class BoundedProxyClients implements AutoCloseable {
	public enum Traffic {
		REQUEST, EXECUTION, STREAM
	}
	private final Map<Traffic, ConnectionProvider> pools = new EnumMap<>(Traffic.class);
	private final Map<Traffic, WebClient> clients = new EnumMap<>(Traffic.class);
	private final Duration requestTimeout;

	public BoundedProxyClients(String name, int connections, int streamConnections, Duration acquireTimeout,
			Duration connectTimeout, Duration requestTimeout, Duration executionTimeout, Duration streamIdleTimeout) {
		this.requestTimeout = positive(requestTimeout);
		positive(acquireTimeout);
		positive(connectTimeout);
		positive(executionTimeout);
		positive(streamIdleTimeout);
		if (connections < 1 || streamConnections < 1)
			throw new IllegalArgumentException("Proxy connection limits must be positive");
		for (Traffic traffic : Traffic.values()) {
			int limit = traffic == Traffic.REQUEST ? connections : streamConnections;
			ConnectionProvider pool = ConnectionProvider.builder(name + "-" + traffic.name().toLowerCase())
					.maxConnections(limit).pendingAcquireMaxCount(limit).pendingAcquireTimeout(acquireTimeout)
					.maxIdleTime(Duration.ofSeconds(30)).maxLifeTime(Duration.ofMinutes(5)).build();
			pools.put(traffic, pool);
			Duration timeout = switch (traffic) {
				case REQUEST -> requestTimeout;
				case EXECUTION -> executionTimeout;
				case STREAM -> streamIdleTimeout;
			};
			HttpClient http = HttpClient.create(pool).compress(false).followRedirect(false).disableRetry(true)
					.option(ChannelOption.CONNECT_TIMEOUT_MILLIS, Math.toIntExact(connectTimeout.toMillis()))
					.responseTimeout(timeout);
			clients.put(traffic, WebClient.builder().clientConnector(new ReactorClientHttpConnector(http)).build());
		}
	}

	public WebClient client(Traffic traffic) {
		return clients.get(traffic);
	}
	public Duration requestTimeout() {
		return requestTimeout;
	}

	public static Traffic traffic(HttpHeaders headers, String path, boolean execution) {
		String accept = headers.getFirst(HttpHeaders.ACCEPT);
		String contentType = headers.getFirst(HttpHeaders.CONTENT_TYPE);
		if (accept != null && accept.contains("text/event-stream") || path.endsWith("/events")
				|| path.endsWith("/stream") || headers.containsHeader(HttpHeaders.RANGE)
				|| contentType != null
						&& (contentType.startsWith("multipart/") || contentType.startsWith("application/octet-stream"))
				|| path.startsWith("/api/media/") || path.contains("/analysis-media/") || path.endsWith("/download"))
			return Traffic.STREAM;
		return execution ? Traffic.EXECUTION : Traffic.REQUEST;
	}

	@Override
	public void close() {
		pools.values().forEach(ConnectionProvider::dispose);
	}
	private static Duration positive(Duration value) {
		if (value == null || value.isZero() || value.isNegative())
			throw new IllegalArgumentException("Proxy timeouts must be positive");
		return value;
	}
}
