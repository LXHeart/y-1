package com.grassland.edge.proxy;

import com.grassland.http.ProxyHeaders;
import java.net.InetSocketAddress;
import org.springframework.http.HttpHeaders;

/**
 * Edge compatibility facade; both proxy hops use the same end-to-end header
 * policy.
 */
public final class ProxyHeaderPolicy {
	private ProxyHeaderPolicy() {
	}
	public static HttpHeaders requestHeaders(HttpHeaders source) {
		return ProxyHeaders.requestHeaders(source);
	}
	public static HttpHeaders requestHeaders(HttpHeaders source, InetSocketAddress peer) {
		return ProxyHeaders.requestHeaders(source, peer);
	}
	public static HttpHeaders responseHeaders(HttpHeaders source) {
		return ProxyHeaders.responseHeaders(source);
	}
}
