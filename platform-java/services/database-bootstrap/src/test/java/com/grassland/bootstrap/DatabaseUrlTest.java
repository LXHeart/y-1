package com.grassland.bootstrap;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.grassland.database.DatabaseUrls;
import org.junit.jupiter.api.Test;

/**
 * 共享库 DatabaseUrls 解析的回归用例(本地旧拷贝 DatabaseUrl 已删除,旧实现对 userInfo 的原始取值方式 在密码含 at
 * 符号时 URI 整体解析失败、host=null 直接崩溃)加引导模块保留的 fail-fast:共享库不校验 host/库名,缺失时由
 * DatabaseBootstrapApplication.parseDatabaseUrl 拦截,不进入连接重试风暴。含 @
 * 两形态经生产入口锁定:校验若退回 URI 原生解析(双 @ 即 host=null,旧拷贝缺陷模式)或分割口径改坏,用例立即变红。
 */
class DatabaseUrlTest {

	@Test
	void parsesUserPasswordHostPortAndDatabase() {
		DatabaseUrls.JdbcParts parts = DatabaseUrls.parse("postgres://lxh:test-secret@db.example.com:55432/grassland");

		assertThat(parts.jdbcUrl()).isEqualTo("jdbc:postgresql://db.example.com:55432/grassland");
		assertThat(parts.user()).isEqualTo("lxh");
		assertThat(parts.password()).isEqualTo("test-secret");
	}

	@Test
	void omitsPortSegmentForPortlessUrlInsteadOfWritingMinusOne() {
		DatabaseUrls.JdbcParts parts = DatabaseUrls.parse("postgres://lxh:test-secret@pooler.neon.tech/grassland");

		assertThat(parts.jdbcUrl()).isEqualTo("jdbc:postgresql://pooler.neon.tech/grassland");
	}

	@Test
	void keepsPasswordContainingAtSign() {
		DatabaseUrls.JdbcParts parts = DatabaseBootstrapApplication
				.parseDatabaseUrl("postgres://lxh:test-Aa@111111@db.example.com/grassland");

		assertThat(parts.user()).isEqualTo("lxh");
		assertThat(parts.password()).isEqualTo("test-Aa@111111");
		assertThat(parts.jdbcUrl()).isEqualTo("jdbc:postgresql://db.example.com/grassland");
	}

	@Test
	void keepsUserContainingAtSign() {
		DatabaseUrls.JdbcParts parts = DatabaseBootstrapApplication
				.parseDatabaseUrl("postgres://lxh@corp:pass@db.example.com/grassland");

		assertThat(parts.user()).isEqualTo("lxh@corp");
		assertThat(parts.password()).isEqualTo("pass");
		assertThat(parts.jdbcUrl()).isEqualTo("jdbc:postgresql://db.example.com/grassland");
	}

	@Test
	void keepsSslmodeButDropsChannelBindingQueryParams() {
		DatabaseUrls.JdbcParts parts = DatabaseUrls
				.parse("postgres://lxh:test-secret@db.example.com/grassland?sslmode=require&channel_binding=require");

		assertThat(parts.jdbcUrl()).isEqualTo("jdbc:postgresql://db.example.com/grassland?sslmode=require");
	}

	@Test
	void toleratesMissingUserInfo() {
		DatabaseUrls.JdbcParts parts = DatabaseUrls.parse("postgres://db.example.com/grassland");

		assertThat(parts.jdbcUrl()).isEqualTo("jdbc:postgresql://db.example.com/grassland");
		assertThat(parts.user()).isEmpty();
		assertThat(parts.password()).isEmpty();
	}

	@Test
	void throwsWhenDatabaseUrlMissingDatabaseName() {
		assertThatThrownBy(
				() -> DatabaseBootstrapApplication.parseDatabaseUrl("postgres://lxh:test-secret@db.example.com"))
				.isInstanceOf(IllegalArgumentException.class)
				.hasMessage("DATABASE_URL must include host and database name");
	}

	@Test
	void throwsWhenDatabaseUrlMissingHost() {
		assertThatThrownBy(() -> DatabaseBootstrapApplication.parseDatabaseUrl("postgres:///grassland"))
				.isInstanceOf(IllegalArgumentException.class)
				.hasMessage("DATABASE_URL must include host and database name");
		assertThatThrownBy(() -> DatabaseBootstrapApplication.parseDatabaseUrl("postgres://user:pass@/grassland"))
				.isInstanceOf(IllegalArgumentException.class)
				.hasMessage("DATABASE_URL must include host and database name");
	}
}
