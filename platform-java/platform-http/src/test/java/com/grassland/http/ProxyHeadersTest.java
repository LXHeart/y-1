package com.grassland.http;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.InetSocketAddress;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;

class ProxyHeadersTest {
	@Test
	void bothHopsPreserveIdentityRangesCookiesAndForwardingWhileRemovingConnectionHeaders() {
		var input = new HttpHeaders();
		input.set(HttpHeaders.HOST, "upstream.invalid");
		input.set(HttpHeaders.CONNECTION, "keep-alive, X-Hop-Only");
		input.set("X-Hop-Only", "internal");
		input.set("X-Grassland-Identity", "signed-assertion");
		input.set(HttpHeaders.RANGE, "bytes=0-9");
		input.add(HttpHeaders.SET_COOKIE, "a=1");
		input.add(HttpHeaders.SET_COOKIE, "b=2");
		var edge = ProxyHeaders.requestHeaders(input, new InetSocketAddress("127.0.0.1", 80));
		assertThat(edge.getFirst("X-Forwarded-For")).isEqualTo("127.0.0.1");
		var worker = ProxyHeaders.requestHeaders(edge, new InetSocketAddress("127.0.0.2", 80));
		assertThat(worker.getFirst("X-Forwarded-For")).isEqualTo("127.0.0.1");
		assertThat(worker.getFirst("X-Grassland-Identity")).isEqualTo("signed-assertion");
		assertThat(worker.getFirst(HttpHeaders.RANGE)).isEqualTo("bytes=0-9");
		assertThat(worker.headerNames()).doesNotContain(HttpHeaders.HOST, HttpHeaders.CONNECTION, "X-Hop-Only");
		assertThat(ProxyHeaders.requestHeaders(input).getFirst(HttpHeaders.HOST)).isNull();
		var response = ProxyHeaders.responseHeaders(input);
		assertThat(response.get(HttpHeaders.SET_COOKIE)).containsExactly("a=1", "b=2");
		assertThat(response.getFirst("X-Hop-Only")).isNull();
	}
}
