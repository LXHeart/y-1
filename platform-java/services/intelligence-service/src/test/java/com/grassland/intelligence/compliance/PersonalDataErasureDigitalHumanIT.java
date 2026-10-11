package com.grassland.intelligence.compliance;

import static org.assertj.core.api.Assertions.assertThat;

import com.grassland.intelligence.IntelligenceItSupport;
import java.time.Duration;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.r2dbc.core.DatabaseClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * 数字人表族销户口径 IT（数字人退役收口）。
 *
 * <p>
 * 原覆盖来自 digitalhuman 包的 DigitalHumanErasureIT（TC105G-02-01）；包与
 * DigitalHumanCleanupWorker 随 runtime 退役（已 410）删除后，本类保留仍成立的 DB 侧语义：
 * dh_* 表族行删除（子先父后顺序经 FK 隐式验证）、dh_invocation 经济事实脱敏保留（未决调用阻塞
 * verify 不伪 completed）、dh_asset_attachment 按 K13.5 个人素材 Scope 删除/组织保留、
 * dh_cleanup 残留登记行随批次删除不再阻塞销户、幂等重放与对照账号边界。
 * 远端句柄收口（C105G-02 dh_remote_cleanup）与 Redis 易失键清除随 runtime 与写入口一并消失，
 * 不在本类范围（易失键无写入口后由既有 TTL ≤ 会话终止 +20 分钟兜底）。
 */
class PersonalDataErasureDigitalHumanIT extends IntelligenceItSupport {

	@Autowired
	private DatabaseClient db;
	@Autowired
	private PersonalDataErasureService erasure;
	@Autowired
	private IntelligenceAccountLifecycleRepository lifecycle;

	@DynamicPropertySource
	static void erasureProps(DynamicPropertyRegistry registry) {
		// 同 PersonalDataErasureIT：关掉调度 worker，由测试直接驱动。
		registry.add("intelligence.erasure.enabled", () -> "false");
	}

	/** 双端自清（共享容器防跨类污染）：负例有意保留的证据行在类退出前按 FK 序清空。 */
	@BeforeEach
	@AfterEach
	void drainResidue() {
		db.sql("DELETE FROM dh_cleanup").then().then(db.sql("DELETE FROM dh_asset_attachment").then())
				.then(db.sql("DELETE FROM dh_recording").then()).then(db.sql("DELETE FROM dh_avatar").then())
				.then(db.sql("DELETE FROM dh_invocation WHERE owner_account_id LIKE 'dh-ret-%'").then())
				.then(db.sql("DELETE FROM dh_operation WHERE owner_account_id LIKE 'dh-ret-%'").then())
				.then(db.sql("DELETE FROM dh_transcript WHERE owner_account_id LIKE 'dh-ret-%'").then())
				.then(db.sql("DELETE FROM dh_event WHERE owner_account_id LIKE 'dh-ret-%'").then())
				.then(db.sql("DELETE FROM dh_turn WHERE owner_account_id LIKE 'dh-ret-%'").then())
				.then(db.sql("DELETE FROM dh_session WHERE owner_account_id LIKE 'dh-ret-%'").then())
				.then(db.sql("DELETE FROM dh_preview WHERE owner_account_id LIKE 'dh-ret-%'").then())
				.then(db.sql("DELETE FROM dh_profile_revision WHERE owner_account_id LIKE 'dh-ret-%'").then())
				.then(db.sql("DELETE FROM dh_profile WHERE owner_account_id LIKE 'dh-ret-%'").then())
				.then(db.sql("DELETE FROM content_asset WHERE owner_account_id LIKE 'dh-ret-%'").then())
				.then(db.sql("DELETE FROM media_reference WHERE owner_account_id LIKE 'dh-ret-%'").then())
				.then(db.sql("DELETE FROM personal_data_erasure_object WHERE manifest_id IN"
						+ " (SELECT id FROM personal_data_erasure_manifest WHERE account_id LIKE 'dh-ret-%')").then())
				.then(db.sql("DELETE FROM personal_data_erasure_step WHERE manifest_id IN"
						+ " (SELECT id FROM personal_data_erasure_manifest WHERE account_id LIKE 'dh-ret-%')").then())
				.then(db.sql("DELETE FROM personal_data_erasure_manifest WHERE account_id LIKE 'dh-ret-%'").then())
				.then(db.sql("DELETE FROM intelligence_account_lifecycle WHERE account_id LIKE 'dh-ret-%'").then())
				.block(Duration.ofSeconds(20));
	}

	@Test
	void dhRowsErasedWithEconomicFactsRetainedAndScopeKept() {
		String a = "dh-ret-a-" + UUID.randomUUID();
		String b = "dh-ret-b-" + UUID.randomUUID();
		Seeded seeded = seedFullInventory(a);
		seedProfile(b, "B 的角色");

		UUID request = UUID.randomUUID();
		lifecycle.prepare(a, request).block(Duration.ofSeconds(10));
		var manifest = erasure.plan(a, request).block(Duration.ofSeconds(10));
		var first = erasure.process(manifest.id()).block(Duration.ofSeconds(60));
		assertThat(first.state()).as("receipt=%s", first).isEqualTo("completed");
		assertThat(first.erased()).isTrue();

		// A 各类 dh 资源清净（逐表；批次依赖序正确由 FK 不炸隐式保证）。
		assertThat(count("dh_profile", a)).isZero();
		assertThat(count("dh_profile_revision", a)).isZero();
		assertThat(count("dh_session", a)).isZero();
		assertThat(count("dh_turn", a)).isZero();
		assertThat(count("dh_event", a)).isZero();
		assertThat(count("dh_transcript", a)).isZero();
		assertThat(count("dh_preview", a)).isZero();
		assertThat(count("dh_recording", a)).isZero();
		assertThat(count("dh_avatar", a)).isZero();
		// worker 已删：残留 pending 登记行随批次删除，不再阻塞销户口径。
		assertThat(count("dh_cleanup", a)).as("dh_cleanup 残留登记随批次删除").isZero();
		// 个人素材附件随注销删除；组织（merchant）素材附件保留（K13.5）。
		assertThat(countById("dh_asset_attachment", seeded.personalAttachment())).isZero();
		assertThat(countById("dh_asset_attachment", seeded.orgAttachment())).isEqualTo(1L);
		assertThat(count("content_asset", a)).as("组织素材行保留").isEqualTo(1L);
		// 经济事实保留（行不删）：已结清调用行原样保留。
		assertThat(count("dh_invocation", a)).as("已结清经济事实行保留").isEqualTo(1L);
		// B 对照不受影响。
		assertThat(count("dh_profile", b)).isEqualTo(1L);
		assertThat(count("dh_profile_revision", b)).isEqualTo(1L);

		// 幂等重放：同 manifest、同终态、计数不变。
		var second = erasure.process(manifest.id()).block(Duration.ofSeconds(60));
		assertThat(second.state()).isEqualTo("completed");
		assertThat(second.counts()).isEqualTo(first.counts());
		assertThat(count("dh_profile", b)).isEqualTo(1L);
	}

	@Test
	void unresolvedDhInvocationMasksUsageAndBlocksCompletion() {
		String a = "dh-ret-u-" + UUID.randomUUID();
		Seeded seeded = seedFullInventory(a);
		// 未决调用：state=unknown 且带个人用量载荷——脱敏保留行、残留阻塞 verify（不伪 completed）。
		exec("INSERT INTO dh_invocation(id, owner_account_id, session_id, turn_id, stage, resource_id, segment_index,"
				+ " operation_id, state, settlement_state, usage_json, provider_snapshot, budget_snapshot,"
				+ " request_hash, deadline_at) VALUES (gen_random_uuid(), :o, CAST(:s AS uuid), NULL, 'render',"
				+ " gen_random_uuid(), 0, gen_random_uuid(), 'unknown', 'pending', '{\"tokens\":1}'::jsonb,"
				+ " '{}'::jsonb, '{}'::jsonb, repeat('0',64), now())", "s", seeded.sessionId().toString(), "o", a);

		UUID request = UUID.randomUUID();
		lifecycle.prepare(a, request).block(Duration.ofSeconds(10));
		var manifest = erasure.plan(a, request).block(Duration.ofSeconds(10));
		var receipt = erasure.process(manifest.id()).block(Duration.ofSeconds(60));

		assertThat(receipt.erased()).as("未决调用不得 completed").isFalse();
		assertThat(receipt.state()).isEqualTo("needs_review");
		assertThat(count("dh_invocation", a)).as("经济事实行保留").isEqualTo(2L);
		assertThat(db.sql("SELECT count(*) AS n FROM dh_invocation WHERE owner_account_id = :o"
				+ " AND state = 'unknown' AND usage_json IS NULL").bind("o", a)
				.map(row -> row.get("n", Long.class)).one().block(Duration.ofSeconds(5)))
						.as("unknown 调用的个人用量载荷已脱敏").isEqualTo(1L);
		assertThat(lifecycle.find(a).block(Duration.ofSeconds(5)).state()).isEqualTo("erasing");
	}

	// ---------- 造数（SQL 口径沿自原 DigitalHumanErasureIT 的已验证 fixture） ----------

	private record Seeded(UUID sessionId, UUID personalAttachment, UUID orgAttachment) {
	}

	private void seedProfile(String owner, String name) {
		UUID profileId = UUID.randomUUID();
		exec("INSERT INTO dh_profile(id, owner_account_id, name, active_revision, status)"
				+ " VALUES (CAST(:id AS uuid), :o, :n, 1, 'active')", "id", profileId.toString(), "o", owner, "n", name);
		exec("INSERT INTO dh_profile_revision(id, owner_account_id, profile_id, revision, persona, greeting, tone,"
				+ " avatar_id, avatar_revision, voice_id, catalog_version) VALUES (gen_random_uuid(), :o,"
				+ " CAST(:id AS uuid), 1, 'p', 'g', 'natural', gen_random_uuid(), 1, 'v', 1)", "id",
				profileId.toString(), "o", owner);
	}

	private Seeded seedFullInventory(String account) {
		seedProfile(account, "A 的角色");
		UUID sessionId = UUID.randomUUID();
		exec("INSERT INTO dh_session(id, owner_account_id, profile_id, profile_revision, profile_name_at_creation,"
				+ " backend_id, preflight_id, controller_id, config_snapshot, state, state_entered_at, content_epoch)"
				+ " VALUES (CAST(:s AS uuid), :o, gen_random_uuid(), 1, 'n', 'mock', gen_random_uuid(),"
				+ " gen_random_uuid(), '{}'::jsonb, 'ended', now(), 2)", "s", sessionId.toString(), "o", account);
		exec("INSERT INTO dh_turn(id, owner_account_id, session_id, request_id, turn_epoch, input_kind, state,"
				+ " started_at) VALUES (gen_random_uuid(), :o, CAST(:s AS uuid), gen_random_uuid(), 1, 'text',"
				+ " 'completed', now())", "s", sessionId.toString(), "o", account);
		exec("INSERT INTO dh_event(session_id, seq, event_id, event_type, payload, owner_account_id)"
				+ " VALUES (CAST(:s AS uuid), 1, gen_random_uuid(), 'session.ended', '{}'::jsonb, :o)", "s",
				sessionId.toString(), "o", account);
		exec("INSERT INTO dh_transcript(id, owner_account_id, session_id, utterance_id, utterance_seq, role,"
				+ " final_text, status, started_at, ended_at, content_epoch) VALUES (gen_random_uuid(), :o,"
				+ " CAST(:s AS uuid), gen_random_uuid(), 1, 'user', '已授权文本', 'complete', now(), now(), 2)", "s",
				sessionId.toString(), "o", account);
		exec("INSERT INTO dh_preview(id, owner_account_id, voice_id, catalog_version, state, expires_at)"
				+ " VALUES (gen_random_uuid(), :o, 'preset-zh-natural-01', 1, 'ready', now() + interval '5 minutes')",
				"o", account);
		// 已结清经济事实（不阻塞）。
		exec("INSERT INTO dh_invocation(id, owner_account_id, session_id, turn_id, stage, resource_id, segment_index,"
				+ " operation_id, state, settlement_state, provider_snapshot, budget_snapshot, request_hash,"
				+ " deadline_at) VALUES (gen_random_uuid(), :o, CAST(:s AS uuid), NULL, 'render', gen_random_uuid(),"
				+ " 0, gen_random_uuid(), 'succeeded', 'settled', '{}'::jsonb, '{}'::jsonb, repeat('0',64), now())",
				"s", sessionId.toString(), "o", account);
		// 形象（ready + 外部句柄行——远端收口已退役，此处只证明行随批次删除）。源媒体行真实存在（FK），
		// 状态置 deleted 避免 manifest 对象登记混入（对象物删归 PersonalDataErasureIT 已测路径）。
		UUID avatarId = UUID.randomUUID();
		UUID avatarMedia = UUID.randomUUID();
		exec("INSERT INTO media_reference(id, owner_account_id, purpose, object_key, mime_type, status, domain_type)"
				+ " VALUES (CAST(:m AS uuid), :o, 'user_upload', :k, 'video/mp4', 'deleted', 'dh-ret-it')", "m",
				avatarMedia.toString(), "o", account, "k", "it-dh-ret/" + avatarMedia);
		exec("INSERT INTO dh_avatar(id, owner_account_id, source_media_id, source, status, revision,"
				+ " rights_version, rights_accepted_at, license_evidence_ref, provider_resource_refs)"
				+ " VALUES (CAST(:a AS uuid), :o, CAST(:m AS uuid), 'personal', 'ready', 1, 'dh-avatar-v1', now(),"
				+ " 'ev-1', CAST(:refs AS jsonb))", "a", avatarId.toString(), "m", avatarMedia.toString(), "o", account,
				"refs", "{\"providerResourceRef\":\"provider-avatar-" + avatarId + "\",\"compatibleBackendIds\":[]}");
		exec("INSERT INTO dh_cleanup(id, owner_account_id, resource_kind, resource_id, object_ref, state, reason)"
				+ " VALUES (gen_random_uuid(), :o, 'avatar', CAST(:a AS uuid), NULL, 'pending', 'avatar_create')", "a",
				avatarId.toString(), "o", account);
		exec("INSERT INTO dh_cleanup(id, owner_account_id, resource_kind, resource_id, object_ref, state, reason)"
				+ " VALUES (gen_random_uuid(), :o, 'avatar_object', CAST(:a AS uuid), 'dha-" + avatarId
				+ "-normalized_png', 'pending', 'avatar-artifact')", "a", avatarId.toString(), "o", account);
		// 未保存临时录制段 + 派生对象登记（worker 已删——登记行由销户批次删除）。
		UUID recordingId = UUID.randomUUID();
		exec("INSERT INTO dh_recording(id, owner_account_id, session_id, start_command_id, state, partial,"
				+ " start_program_ms) VALUES (CAST(:r AS uuid), :o, CAST(:s AS uuid), gen_random_uuid(), 'ready',"
				+ " false, 0)", "r", recordingId.toString(), "s", sessionId.toString(), "o", account);
		exec("INSERT INTO dh_cleanup(id, owner_account_id, resource_kind, resource_id, object_ref, state, reason)"
				+ " VALUES (gen_random_uuid(), :o, 'recording_object', CAST(:r AS uuid), 'dhr-" + recordingId
				+ "-mp4', 'pending', 'recording-artifact')", "r", recordingId.toString(), "o", account);
		// 个人素材 + 附件（随注销删）；组织（merchant）素材 + 附件（保留）。
		UUID personalAsset = seedAsset(account, "personal");
		UUID orgAsset = seedAsset(account, "merchant");
		UUID personalAttachment = seedAttachment(account, personalAsset);
		UUID orgAttachment = seedAttachment(account, orgAsset);
		return new Seeded(sessionId, personalAttachment, orgAttachment);
	}

	private UUID seedAsset(String owner, String libraryType) {
		UUID assetId = UUID.randomUUID();
		UUID mediaId = UUID.randomUUID();
		exec("INSERT INTO media_reference(id, owner_account_id, purpose, object_key, mime_type, status, domain_type)"
				+ " VALUES (CAST(:m AS uuid), :o, 'user_upload', :k, 'video/mp4', 'deleted', 'dh-ret-it')", "m",
				mediaId.toString(), "o", owner, "k", "it-dh-ret/" + mediaId);
		db.sql("INSERT INTO content_asset(id, media_reference_id, library_type, category, owner_account_id, title)"
				+ " VALUES (CAST(:id AS uuid), CAST(:m AS uuid), :lib, 'other', :o, 't')")
				.bind("id", assetId.toString()).bind("m", mediaId.toString()).bind("lib", libraryType)
				.bind("o", owner).then().block(Duration.ofSeconds(5));
		return assetId;
	}

	private UUID seedAttachment(String owner, UUID assetId) {
		UUID attachmentId = UUID.randomUUID();
		exec("INSERT INTO dh_asset_attachment(id, owner_account_id, asset_id, media_reference_id, kind)"
				+ " VALUES (CAST(:id AS uuid), :o, CAST(:a AS uuid), gen_random_uuid(), 'subtitle')", "id",
				attachmentId.toString(), "o", owner, "a", assetId.toString());
		return attachmentId;
	}

	private void exec(String sql, String... pairs) {
		var spec = db.sql(sql);
		for (int i = 0; i + 1 < pairs.length; i += 2) {
			spec = spec.bind(pairs[i], pairs[i + 1]);
		}
		spec.then().block(Duration.ofSeconds(5));
	}

	private long count(String table, String owner) {
		return db.sql("SELECT count(*) AS n FROM " + table + " WHERE owner_account_id = :o").bind("o", owner)
				.map(row -> row.get("n", Long.class)).one().block(Duration.ofSeconds(5));
	}

	private long countById(String table, UUID id) {
		return db.sql("SELECT count(*) AS n FROM " + table + " WHERE id = CAST(:i AS uuid)").bind("i", id.toString())
				.map(row -> row.get("n", Long.class)).one().block(Duration.ofSeconds(5));
	}
}
