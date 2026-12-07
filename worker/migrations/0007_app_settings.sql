-- Deployment-level switches that change without a redeploy.
--
-- Only values an operator may change at runtime belong here; anything that is
-- environment configuration stays in wrangler.toml so it is versioned.
--
-- Rollback (documented, not automated):
--   DROP TABLE IF EXISTS app_settings;

CREATE TABLE IF NOT EXISTS app_settings (
    key        TEXT NOT NULL PRIMARY KEY,
    value      TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
