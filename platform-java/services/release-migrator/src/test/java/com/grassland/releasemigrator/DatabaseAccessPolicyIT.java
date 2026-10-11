package com.grassland.releasemigrator;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.grassland.database.FlywayBootstrap;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.LinkedHashMap;
import java.util.Map;
import javax.sql.DataSource;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

@Testcontainers
class DatabaseAccessPolicyIT {
	@Container
	static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:16-alpine");
	static DataSource owner;
	static Map<String, String> urls;

	@BeforeAll
	static void migrateAndProvision() throws Exception {
		owner = FlywayBootstrap.dataSource(url(POSTGRES.getUsername()), "test-migrator");
		ReleaseMigratorApplication.migrateInReleaseOrder(ReleaseMigratorApplication.flywayStep(owner));
		urls = new LinkedHashMap<>();
		for (String domain : DatabaseAccessProvisioner.DOMAINS)
			urls.put(domain, url("runtime_" + domain));
		DatabaseAccessProvisioner.provision(owner, urls);
		DatabaseAccessProvisioner.provision(owner, urls); // Idempotent upgrade/release.
	}

	static String url(String user) {
		return "postgresql://" + user + ":"
				+ (user.equals(POSTGRES.getUsername()) ? POSTGRES.getPassword() : "test-db-secret-" + user) + "@"
				+ POSTGRES.getHost() + ":" + POSTGRES.getFirstMappedPort() + "/" + POSTGRES.getDatabaseName();
	}

	@Test
	void eachDomainCanReadAndWriteOnlyItsRegisteredTables() throws Exception {
		for (var grant : DatabaseAccessProvisioner.policy()) {
			if (!grant.kind().equals("table"))
				continue;
			try (Connection c = FlywayBootstrap.dataSource(urls.get(grant.domain()), "test").getConnection()) {
				for (String permission : new String[]{"SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "TRIGGER"}) {
					try (var q = c.prepareStatement("SELECT has_table_privilege(current_user, ?, ?)")) {
						q.setString(1, "public." + grant.name());
						q.setString(2, permission);
						try (var rows = q.executeQuery()) {
							rows.next();
							assertThat(rows.getBoolean(1)).as("%s %s %s", grant.domain(), grant.name(), permission)
									.isEqualTo(grant.privileges().contains(permission));
						}
					}
				}
			}
		}
		try (Connection c = FlywayBootstrap.dataSource(urls.get("identity"), "test").getConnection();
				var s = c.createStatement()) {
			s.execute(
					"INSERT INTO app_users (id,email,password_hash) VALUES (gen_random_uuid(),'acl@test.local','hash')");
			assertThatThrownBy(() -> s.execute("UPDATE finance_account SET balance_cents=0 WHERE false"))
					.isInstanceOf(SQLException.class).extracting(e -> ((SQLException) e).getSQLState())
					.isEqualTo("42501");
			assertThatThrownBy(() -> s.execute("DELETE FROM user_settings WHERE false"))
					.isInstanceOf(SQLException.class);
			s.executeQuery("SELECT * FROM user_settings WHERE false");
		}
	}

	@Test
	void edgeCannotWriteAndRuntimeCannotChangeSchemaOrEraseLedger() throws Exception {
		for (String domain : DatabaseAccessProvisioner.DOMAINS) {
			try (Connection c = FlywayBootstrap.dataSource(urls.get(domain), "test").getConnection();
					var s = c.createStatement()) {
				assertThatThrownBy(() -> s.execute("CREATE TABLE public.runtime_must_not_create(id int)"))
						.isInstanceOf(SQLException.class).extracting(e -> ((SQLException) e).getSQLState())
						.isEqualTo("42501");
				assertThatThrownBy(() -> s.execute("CREATE SCHEMA runtime_must_not_create"))
						.isInstanceOf(SQLException.class);
				assertThatThrownBy(() -> s.execute("CREATE TEMP TABLE runtime_must_not_create(id int)"))
						.isInstanceOf(SQLException.class);
				assertThatThrownBy(() -> s.execute("SELECT ledger_maintenance_delete_journals('%')"))
						.isInstanceOf(SQLException.class);
				if (domain.equals("edge")) {
					s.executeQuery("SELECT * FROM account_flag WHERE false");
					assertThatThrownBy(
							() -> s.execute("UPDATE account_flag SET must_change_password=false WHERE false"))
							.isInstanceOf(SQLException.class);
					assertThatThrownBy(() -> s.execute("SELECT * FROM journal WHERE false"))
							.isInstanceOf(SQLException.class);
				}
			}
		}
	}

	@Test
	void runtimeValidationUsesReadOnlyHistoryAccess() {
		for (var service : ReleaseMigratorApplication.ORDER) {
			String domain = service.service().replace("-service", "");
			FlywayBootstrap.runtimeFlyway(FlywayBootstrap.dataSource(urls.get(domain), "test"), service.historyTable(),
					"classpath:db/migratedb/" + service.service(), service.disablePostgresTransactionalLock(),
					"validate");
		}
	}

	@Test
	void sharedOrPrivilegedRuntimeCredentialsAreRejectedBeforeGrantChanges() {
		var invalid = new LinkedHashMap<>(urls);
		invalid.put("edge", url(POSTGRES.getUsername()));
		assertThatThrownBy(() -> DatabaseAccessProvisioner.provision(owner, invalid))
				.isInstanceOf(IllegalArgumentException.class);
		invalid.put("edge", urls.get("finance"));
		assertThatThrownBy(() -> DatabaseAccessProvisioner.provision(owner, invalid))
				.isInstanceOf(IllegalArgumentException.class);
		invalid.put("edge", urls.get("edge").replace("test-db-secret-runtime_edge", "test-db-secret-runtime_identity"));
		assertThatThrownBy(() -> DatabaseAccessProvisioner.provision(owner, invalid))
				.isInstanceOf(IllegalArgumentException.class);
	}
}
