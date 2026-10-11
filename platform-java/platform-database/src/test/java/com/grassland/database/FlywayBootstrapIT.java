package com.grassland.database;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

@Testcontainers
class FlywayBootstrapIT {
	@Container
	static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:16-alpine");
	@TempDir
	Path migrations;

	@Test
	void migrationAndReadOnlyValidationAreSeparateAndPendingSchemaFailsClosed() throws Exception {
		String url = "postgresql://" + POSTGRES.getUsername() + ":" + POSTGRES.getPassword() + "@" + POSTGRES.getHost()
				+ ":" + POSTGRES.getMappedPort(5432) + "/" + POSTGRES.getDatabaseName();
		var owner = FlywayBootstrap.dataSource(url, "test");
		String location = "filesystem:" + migrations;
		Files.writeString(migrations.resolve("V1__initial.sql"), "CREATE TABLE record(id int PRIMARY KEY);");
		FlywayBootstrap.runtimeFlyway(owner, "test_history", location, true, "migrate");
		try (var c = owner.getConnection(); var s = c.createStatement()) {
			s.execute("CREATE ROLE test_runtime LOGIN PASSWORD 'only-test-password'");
			s.execute("GRANT USAGE ON SCHEMA public TO test_runtime");
			s.execute("GRANT SELECT ON test_history TO test_runtime");
		}
		var runtime = FlywayBootstrap
				.dataSource(url.replace(POSTGRES.getUsername() + ":" + POSTGRES.getPassword() + "@",
						"test_runtime:only-test-password@"), "runtime");
		assertThat(FlywayBootstrap.runtimeFlyway(runtime, "test_history", location, false, "validate").info().pending())
				.isEmpty();
		Files.writeString(migrations.resolve("V2__next.sql"), "ALTER TABLE record ADD COLUMN name text;");
		assertThatThrownBy(() -> FlywayBootstrap.runtimeFlyway(runtime, "test_history", location, false, "validate"))
				.isInstanceOf(RuntimeException.class);
		try (var c = owner.getConnection();
				var s = c.createStatement();
				var rows = s.executeQuery("SELECT count(*) FROM test_history WHERE version='2'")) {
			rows.next();
			assertThat(rows.getInt(1)).isZero();
		}
		FlywayBootstrap.runtimeFlyway(owner, "test_history", location, false, "migrate");
		FlywayBootstrap.runtimeFlyway(runtime, "test_history", location, false, "validate");
		assertThatThrownBy(() -> FlywayBootstrap.runtimeFlyway(runtime, "test_history", location, false, "typo"))
				.isInstanceOf(IllegalArgumentException.class);
		assertThatThrownBy(() -> FlywayBootstrap.dataSource("", "test")).isInstanceOf(IllegalStateException.class);
	}
}
