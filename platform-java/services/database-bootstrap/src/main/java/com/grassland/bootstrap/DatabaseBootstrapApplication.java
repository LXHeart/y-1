package com.grassland.bootstrap;

import com.grassland.database.DatabaseUrls;
import java.net.URI;
import javax.sql.DataSource;
import java.sql.Connection;
import java.sql.SQLException;
import org.flywaydb.core.Flyway;
import org.postgresql.ds.PGSimpleDataSource;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.core.env.Environment;

@SpringBootApplication
public class DatabaseBootstrapApplication {

	public static void main(String[] args) {
		ConfigurableApplicationContext context = SpringApplication.run(DatabaseBootstrapApplication.class, args);
		SpringApplication.exit(context);
	}

	@Bean
	DataSource dataSource(Environment environment) {
		String databaseUrl = environment.getProperty("DATABASE_URL");
		if (databaseUrl == null || databaseUrl.isBlank()) {
			throw new IllegalStateException("database-bootstrap needs DATABASE_URL");
		}
		DatabaseUrls.JdbcParts parts = parseDatabaseUrl(databaseUrl);
		PGSimpleDataSource dataSource = new PGSimpleDataSource();
		dataSource.setURL(parts.jdbcUrl());
		dataSource.setUser(parts.user());
		dataSource.setPassword(parts.password());
		return dataSource;
	}

	/**
	 * 共享库 DatabaseUrls 只负责解析,不校验 host/库名——缺省会静默产出垃圾 jdbcUrl 并陷入 30 次×2s
	 * 的连接重试风暴。本模块是生产引导入口,保留旧拷贝的 fail-fast: host 与库名必须仍在,缺失即抛
	 * IllegalArgumentException。
	 */
	static DatabaseUrls.JdbcParts parseDatabaseUrl(String databaseUrl) {
		DatabaseUrls.JdbcParts parts = DatabaseUrls.parse(databaseUrl);
		// 与共享库同口径先剥 scheme、以最后一个 @ 分割 userInfo/host,余下交 URI 提取
		// host/path(密码含 @ 不误伤);缺库名时 getPath() 为 ""/"/",均短于 "/x"。
		int schemeEnd = databaseUrl.indexOf("://");
		String rest = schemeEnd >= 0 ? databaseUrl.substring(schemeEnd + 3) : databaseUrl;
		int userInfoEnd = rest.lastIndexOf('@');
		URI uri = URI.create("http://" + (userInfoEnd >= 0 ? rest.substring(userInfoEnd + 1) : rest));
		if (uri.getHost() == null || uri.getPath() == null || uri.getPath().length() < 2) {
			throw new IllegalArgumentException("DATABASE_URL must include host and database name");
		}
		return parts;
	}

	@Bean
	Flyway flyway(DataSource dataSource) {
		return Flyway.configure().dataSource(dataSource).locations("classpath:db/bootstrap")
				.table("database_bootstrap_flyway_schema").baselineOnMigrate(true).baselineVersion("0").load();
	}

	@Bean
	ApplicationRunner migrateAndVerify(Flyway flyway, DatabaseSchemaVerifier verifier, Environment environment) {
		return (ApplicationArguments ignored) -> {
			int maxAttempts = environment.getProperty("bootstrap.max-attempts", Integer.class, 30);
			long retryDelayMs = environment.getProperty("bootstrap.retry-delay-ms", Long.class, 2_000L);
			SQLException lastFailure = null;
			for (int attempt = 1; attempt <= maxAttempts; attempt++) {
				try (Connection ignoredConnection = verifier.dataSource().getConnection()) {
					lastFailure = null;
					break;
				} catch (SQLException failure) {
					lastFailure = failure;
					if (attempt == maxAttempts) {
						throw failure;
					}
					Thread.sleep(retryDelayMs);
				}
			}
			if (lastFailure != null) {
				throw lastFailure;
			}
			flyway.migrate();
			verifier.verify();
		};
	}
}
