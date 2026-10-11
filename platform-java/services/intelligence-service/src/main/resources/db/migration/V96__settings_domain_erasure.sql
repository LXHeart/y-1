-- #109: Intelligence owns legacy user_settings writes and account-erasure cleanup.
-- Upgrade existing manifests explicitly; no settings data is deleted by migration.
INSERT INTO personal_data_erasure_step(manifest_id, resource_kind, state)
SELECT m.id, 'user_settings', CASE WHEN EXISTS (
    SELECT 1 FROM user_settings s WHERE s.user_id::text = m.account_id
) THEN 'pending' ELSE 'succeeded' END
FROM personal_data_erasure_manifest m
ON CONFLICT (manifest_id, resource_kind) DO NOTHING;

UPDATE personal_data_erasure_manifest m
SET state = 'db_cleaning', verified_at = NULL
WHERE state = 'completed' AND EXISTS (
    SELECT 1 FROM personal_data_erasure_step s
    WHERE s.manifest_id = m.id AND s.resource_kind = 'user_settings' AND s.state = 'pending'
);
UPDATE intelligence_account_lifecycle l
SET state = 'erasing', erased_at = NULL, revision = revision + 1, updated_at = now()
WHERE state = 'erased' AND EXISTS (
    SELECT 1 FROM personal_data_erasure_manifest m
    WHERE m.account_id = l.account_id AND m.closure_request_id = l.closure_request_id
      AND m.state = 'db_cleaning'
);

CREATE FUNCTION intelligence_guard_settings_write() RETURNS trigger AS $$
DECLARE gate_state text;
BEGIN
    INSERT INTO intelligence_account_lifecycle(account_id) VALUES (NEW.user_id::text)
    ON CONFLICT (account_id) DO NOTHING;
    SELECT state INTO gate_state FROM intelligence_account_lifecycle
    WHERE account_id = NEW.user_id::text FOR SHARE;
    IF gate_state <> 'active' THEN
        RAISE EXCEPTION 'account_closure_barrier: settings write after account freeze' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_user_settings_lifecycle
    BEFORE INSERT OR UPDATE ON user_settings
    FOR EACH ROW EXECUTE FUNCTION intelligence_guard_settings_write();
