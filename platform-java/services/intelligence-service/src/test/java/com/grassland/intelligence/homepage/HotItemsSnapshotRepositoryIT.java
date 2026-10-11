package com.grassland.intelligence.homepage;

import static org.assertj.core.api.Assertions.assertThat;

import com.grassland.intelligence.IntelligenceItSupport;
import java.time.Instant;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

/**
 * {@code hot_items_snapshot} 归档链真实数据库回归（真实失败模式：latestFetchedAt 空表时
 * max() 聚合返回一行 NULL，one() 对 null 映射抛 NPE 且被 archive() 的 onErrorResume 静默吞掉，
 * 首次归档永不落库 →「今天/本周」恒空；mock 单测绕过了 R2dbc 该行为，见 HotItemsHistoryServiceTest）。
 */
class HotItemsSnapshotRepositoryIT extends IntelligenceItSupport {

	private static final String ONE_ITEM = "[{\"platform\":\"weibo\",\"label\":\"微博\","
			+ "\"items\":[{\"rank\":1,\"title\":\"回归条目\"}]}]";

	@Autowired
	private HotItemsSnapshotRepository snapshots;

	@Autowired
	private HotItemsHistoryService history;

	@BeforeEach
	void clean() {
		db.sql("DELETE FROM hot_items_snapshot").then().block();
	}

	@Test
	@DisplayName("空表：latestFetchedAt 为 empty（不再 NPE）；首次 archive 真实落库")
	void emptyTableLatestIsEmptyAndFirstArchivePersists() {
		assertThat(snapshots.latestFetchedAt("60s").blockOptional()).isEmpty();

		history.archive(ONE_ITEM, Instant.now(), "60s").block();

		assertThat(countAll()).isEqualTo(1L);
		assertThat(snapshots.latestFetchedAt("60s").blockOptional()).isPresent();
	}

	@Test
	@DisplayName("节流窗口（默认 300s）内同 provider 跳过归档；分 provider 互不节流")
	void throttleWithinWindowAndProviderIsolation() {
		Instant base = Instant.now();
		history.archive(ONE_ITEM, base.minusSeconds(600), "60s").block();
		history.archive(ONE_ITEM, base, "60s").block();
		history.archive(ONE_ITEM, base.plusSeconds(1), "60s").block(); // 距上次 1s < 300s → 跳过
		history.archive(ONE_ITEM, base.plusSeconds(1), "alapi").block(); // 分源独立节流

		assertThat(countAll()).isEqualTo(3L);
		assertThat(snapshots.findSince(base.minusSeconds(700), "60s").collectList().block()).hasSize(2);
		assertThat(snapshots.findSince(base.minusSeconds(700), "alapi").collectList().block()).hasSize(1);
	}

	@Test
	@DisplayName("归档顺带清理保留窗口（默认 14 天）外的旧行")
	void archiveCleansExpiredRows() {
		Instant now = Instant.now();
		history.archive(ONE_ITEM, now.minusSeconds(86400 * 20), "60s").block(); // 20 天前 → 下次归档时清理
		history.archive(ONE_ITEM, now, "60s").block();

		assertThat(countAll()).isEqualTo(1L);
	}

	private Long countAll() {
		return db.sql("SELECT count(*) AS c FROM hot_items_snapshot")
				.map(row -> row.get("c", Long.class)).one().block();
	}
}
