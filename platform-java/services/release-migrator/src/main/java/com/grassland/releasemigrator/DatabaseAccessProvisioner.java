package com.grassland.releasemigrator;

import com.grassland.database.DatabaseUrls;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import javax.sql.DataSource;
import org.springframework.core.env.Environment;

/**
 * Explicit, transactional ACL provisioning after all release migrations. Never
 * used by runtime services.
 */
final class DatabaseAccessProvisioner {
	static final List<String> DOMAINS = List.of("edge", "identity", "marketplace", "finance", "trust", "intelligence");
	record Grant(String domain, String kind, String name, String privileges) {
	}

	private DatabaseAccessProvisioner() {
	}

	static void provision(DataSource source, Environment env) throws Exception {
		Map<String, String> urls = new LinkedHashMap<>();
		for (String domain : DOMAINS)
			urls.put(domain, env.getRequiredProperty(domain.toUpperCase() + "_DATABASE_URL"));
		provision(source, urls);
	}

	static List<Grant> policy() throws Exception {
		try (var resource = DatabaseAccessProvisioner.class.getResourceAsStream("/database-access.v1.csv")) {
			if (resource == null)
				throw new IllegalStateException("Database access policy is missing");
			try (var reader = new BufferedReader(new InputStreamReader(resource, StandardCharsets.UTF_8))) {
				List<Grant> grants = new ArrayList<>();
				for (String line : reader.lines().skip(1).toList()) {
					String[] fields = line.split(",", -1);
					if (fields.length != 5 || !DOMAINS.contains(fields[0]) || !fields[2].matches("[a-z_][a-z_0-9]*"))
						throw new IllegalStateException("Invalid database access policy");
					grants.add(new Grant(fields[0], fields[1], fields[2], fields[3].replace('|', ',')));
				}
				return grants;
			}
		}
	}

	static void provision(DataSource source, Map<String, String> urls) throws Exception {
		List<Grant> grants = policy();
		Map<String, String> roles = new LinkedHashMap<>();
		Set<String> unique = new HashSet<>();
		Set<String> passwords = new HashSet<>();
		if (source instanceof org.postgresql.ds.PGSimpleDataSource postgres)
			passwords.add(postgres.getPassword());
		try (Connection c = source.getConnection()) {
			c.setAutoCommit(false);
			try {
				URI migration = URI.create(c.getMetaData().getURL().substring("jdbc:".length()));
				String owner = c.getMetaData().getUserName();
				// Prevalidate every credential before applying any role/ACL changes. Values are
				// never logged.
				for (String domain : DOMAINS) {
					String url = urls.get(domain);
					if (url == null || url.isBlank())
						throw new IllegalArgumentException(domain + " database URL is required");
					var credentials = DatabaseUrls.parse(url);
					URI runtime = URI.create(credentials.jdbcUrl().substring("jdbc:".length()));
					if (!migration.getHost().equals(runtime.getHost()) || port(migration) != port(runtime)
							|| !migration.getPath().equals(runtime.getPath()))
						throw new IllegalArgumentException(
								domain + " runtime and migration URLs must address the same database endpoint");
					String role = credentials.user();
					if (role == null || role.isBlank() || role.equals(owner) || !unique.add(role)
							|| role.startsWith("pg_") || credentials.password() == null
							|| credentials.password().isBlank() || !passwords.add(credentials.password()))
						throw new IllegalArgumentException("Each domain needs a distinct non-owner login and password");
					roles.put(domain, role);
					verifyRestrictedRole(c, role);
				}
				assertTableInventory(c, grants);
				assertFunctionInventory(c, grants);
				for (String domain : DOMAINS) {
					var credential = DatabaseUrls.parse(urls.get(domain));
					String role = roles.get(domain);
					boolean exists;
					try (var q = c.prepareStatement("SELECT 1 FROM pg_roles WHERE rolname = ?")) {
						q.setString(1, role);
						try (var rows = q.executeQuery()) {
							exists = rows.next();
						}
					}
					execute(c,
							(exists ? "ALTER" : "CREATE") + " ROLE " + ident(role)
									+ " LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD "
									+ literal(credential.password()));
				}
				execute(c, "REVOKE CREATE ON SCHEMA public FROM PUBLIC");
				execute(c, "REVOKE CREATE, TEMPORARY ON DATABASE " + ident(c.getCatalog()) + " FROM PUBLIC");
				for (String role : roles.values()) {
					execute(c, "REVOKE ALL ON SCHEMA public FROM " + ident(role));
					execute(c, "GRANT USAGE ON SCHEMA public TO " + ident(role));
					execute(c, "REVOKE ALL ON ALL TABLES IN SCHEMA public FROM " + ident(role));
					execute(c, "REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM " + ident(role));
					execute(c, "REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM " + ident(role));
					execute(c,
							"REVOKE CREATE, TEMPORARY ON DATABASE " + ident(c.getCatalog()) + " FROM " + ident(role));
					execute(c, "GRANT CONNECT ON DATABASE " + ident(c.getCatalog()) + " TO " + ident(role));
				}
				// No PUBLIC grants may undo per-service restrictions.
				execute(c, "REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC");
				execute(c, "REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC");
				Map<String, String> tableOwners = new HashMap<>();
				for (Grant grant : grants) {
					if (grant.kind().equals("function")) {
						grantFunction(c, grant, roles.get(grant.domain()));
					} else {
						execute(c, "GRANT " + grant.privileges() + " ON TABLE public." + ident(grant.name()) + " TO "
								+ ident(roles.get(grant.domain())));
						if (grant.kind().equals("table"))
							tableOwners.put(grant.name(), roles.get(grant.domain()));
					}
				}
				// Sequence ownership follows its actual table dependency, never a guessed name
				// prefix.
				try (var q = c.createStatement(); var rows = q.executeQuery("""
						SELECT sequence.relname, parent.relname
						FROM pg_class sequence JOIN pg_namespace n ON n.oid = sequence.relnamespace
						JOIN pg_depend d ON d.objid = sequence.oid AND d.deptype IN ('a', 'i')
						JOIN pg_class parent ON parent.oid = d.refobjid
						WHERE n.nspname = 'public' AND sequence.relkind = 'S'
						""")) {
					while (rows.next()) {
						String role = tableOwners.get(rows.getString(2));
						if (role == null)
							throw new IllegalStateException("Sequence has no registered domain owner");
						execute(c, "GRANT USAGE, SELECT ON SEQUENCE public." + ident(rows.getString(1)) + " TO "
								+ ident(role));
					}
				}
				c.commit();
			} catch (Exception error) {
				c.rollback();
				throw error;
			}
		}
	}

	private static void verifyRestrictedRole(Connection c, String role) throws SQLException {
		try (var q = c.prepareStatement("""
				SELECT r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls
				    OR EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid)
				    OR EXISTS (SELECT 1 FROM pg_class t WHERE t.relowner = r.oid)
				    OR EXISTS (SELECT 1 FROM pg_proc p WHERE p.proowner = r.oid)
				    OR EXISTS (SELECT 1 FROM pg_namespace n WHERE n.nspowner = r.oid)
				    OR EXISTS (SELECT 1 FROM pg_database d WHERE d.datdba = r.oid)
				FROM pg_roles r WHERE r.rolname = ?
				""")) {
			q.setString(1, role);
			try (var rows = q.executeQuery()) {
				if (rows.next() && rows.getBoolean(1))
					throw new IllegalArgumentException(
							"Runtime login has ownership, role membership or administrative privileges");
			}
		}
	}

	private static void assertTableInventory(Connection c, List<Grant> grants) throws SQLException {
		Set<String> registered = new HashSet<>(Set.of("database_bootstrap_flyway_schema"));
		grants.stream().filter(g -> !g.kind().equals("function")).forEach(g -> registered.add(g.name()));
		Set<String> actual = new HashSet<>();
		try (var q = c.createStatement(); var rows = q.executeQuery("""
				SELECT relname FROM pg_class t JOIN pg_namespace n ON n.oid=t.relnamespace
				WHERE n.nspname='public' AND relkind IN ('r','p','v','m','f')
				AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid=t.oid AND d.deptype='e')
				""")) {
			while (rows.next())
				actual.add(rows.getString(1));
		}
		if (!actual.equals(registered))
			throw new IllegalStateException("Released table inventory differs from database-access.v1.csv");
	}

	private static void assertFunctionInventory(Connection c, List<Grant> grants) throws SQLException {
		Set<String> registered = new HashSet<>();
		grants.stream().filter(g -> g.kind().equals("function")).forEach(g -> registered.add(g.name()));
		Set<String> actual = new HashSet<>();
		try (var q = c.createStatement(); var rows = q.executeQuery("""
				SELECT proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
				WHERE n.nspname='public'
				AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass
				    AND d.objid=p.oid AND d.deptype='e')
				""")) {
			while (rows.next())
				actual.add(rows.getString(1));
		}
		if (!actual.equals(registered))
			throw new IllegalStateException("Released function inventory differs from database-access.v1.csv");
	}

	private static void grantFunction(Connection c, Grant grant, String role) throws SQLException {
		try (var q = c.prepareStatement("""
				SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
				WHERE n.nspname='public' AND p.proname=?
				""")) {
			q.setString(1, grant.name());
			try (var rows = q.executeQuery()) {
				boolean found = false;
				while (rows.next()) {
					found = true;
					String signature = rows.getString(1);
					execute(c, "REVOKE ALL ON FUNCTION " + signature + " FROM PUBLIC");
					if (!grant.privileges().equals("NONE"))
						execute(c, "GRANT EXECUTE ON FUNCTION " + signature + " TO " + ident(role));
				}
				if (!found)
					throw new IllegalStateException("Registered database function missing: " + grant.name());
			}
		}
	}

	private static int port(URI uri) {
		return uri.getPort() == -1 ? 5432 : uri.getPort();
	}
	private static String ident(String value) {
		return "\"" + value.replace("\"", "\"\"") + "\"";
	}
	private static String literal(String value) {
		return "'" + value.replace("'", "''") + "'";
	}
	private static void execute(Connection c, String sql) throws SQLException {
		try (var statement = c.createStatement()) {
			statement.execute(sql);
		}
	}
}
