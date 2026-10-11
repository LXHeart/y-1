package com.grassland.intelligence.config;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import org.springframework.http.server.PathContainer;
import org.springframework.stereotype.Component;
import org.springframework.web.util.pattern.PathPattern;
import org.springframework.web.util.pattern.PathPatternParser;

@Component
public final class IntelligenceExecutionRoutes {
	private record Route(List<String> methods, PathPattern path) {
	}
	private final List<Route> routes;

	public IntelligenceExecutionRoutes() throws Exception {
		try (var input = getClass().getResourceAsStream("/contracts/intelligence-execution-routes.v1.json")) {
			var root = new ObjectMapper().readTree(input);
			if (root.path("schemaVersion").asInt() != 1)
				throw new IllegalStateException("Unsupported execution route policy");
			var parser = new PathPatternParser();
			var result = new java.util.ArrayList<Route>();
			for (var route : root.path("routes")) {
				var methods = new java.util.ArrayList<String>();
				route.path("methods").forEach(method -> methods.add(method.asText()));
				result.add(new Route(List.copyOf(methods), parser.parse(route.path("path").asText())));
			}
			routes = List.copyOf(result);
		}
	}

	public boolean execution(String method, String path) {
		PathContainer parsed = PathContainer.parsePath(path);
		return routes.stream().anyMatch(route -> route.methods().contains(method) && route.path().matches(parsed));
	}
}
