import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema.js';

export const DATA_DIR = path.resolve(
  process.env.DATA_DIR || path.resolve(process.cwd(), 'data')
);
export const ICONS_DIR = path.join(DATA_DIR, 'icons');
export const BACKGROUNDS_DIR = path.join(DATA_DIR, 'backgrounds');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(ICONS_DIR, { recursive: true });
fs.mkdirSync(BACKGROUNDS_DIR, { recursive: true });

const dbPath = path.join(DATA_DIR, 'flynav.db');
export const sqlite = new Database(dbPath);

sqlite.pragma('journal_mode = WAL');
sqlite.pragma('foreign_keys = ON');
sqlite.pragma('busy_timeout = 5000');

sqlite.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS groups (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    icon TEXT NOT NULL DEFAULT '',
    view_mode TEXT NOT NULL DEFAULT 'card',
    visibility TEXT NOT NULL DEFAULT 'public',
    sort_order INTEGER NOT NULL DEFAULT 0,
    namespace TEXT,
    external_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS links (
    id TEXT PRIMARY KEY,
    group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    external_url TEXT NOT NULL DEFAULT '',
    internal_url TEXT NOT NULL DEFAULT '',
    icon TEXT NOT NULL DEFAULT '',
    card_size TEXT NOT NULL DEFAULT '1x1',
    visibility TEXT NOT NULL DEFAULT 'public',
    open_target TEXT NOT NULL DEFAULT '_blank',
    tags TEXT NOT NULL DEFAULT '[]',
    sort_order INTEGER NOT NULL DEFAULT 0,
    click_count INTEGER NOT NULL DEFAULT 0,
    health_enabled INTEGER NOT NULL DEFAULT 0,
    namespace TEXT,
    external_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS api_keys (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    token_prefix TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    scopes TEXT NOT NULL DEFAULT '["read"]',
    expires_at TEXT,
    last_used_at TEXT,
    revoked_at TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS health_checks (
    link_id TEXT PRIMARY KEY REFERENCES links(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'unknown',
    latency_ms INTEGER,
    http_status INTEGER,
    error_message TEXT,
    checked_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS site_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS servers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    host TEXT NOT NULL,
    port INTEGER NOT NULL DEFAULT 22,
    username TEXT NOT NULL DEFAULT 'root',
    region TEXT NOT NULL DEFAULT 'LAN',
    auth_type TEXT NOT NULL DEFAULT 'password',
    secret_encrypted TEXT NOT NULL DEFAULT '',
    passphrase_encrypted TEXT,
    tags TEXT NOT NULL DEFAULT '[]',
    sort_order INTEGER NOT NULL DEFAULT 0,
    monitor_enabled INTEGER NOT NULL DEFAULT 1,
    last_status TEXT NOT NULL DEFAULT 'unknown',
    last_metrics_json TEXT,
    last_error TEXT,
    last_checked_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ssh_snippets (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    command TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'general',
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ssh_audit_logs (
    id TEXT PRIMARY KEY,
    server_id TEXT NOT NULL,
    server_name TEXT NOT NULL,
    username TEXT NOT NULL,
    action TEXT NOT NULL,
    command TEXT NOT NULL DEFAULT '',
    exit_code INTEGER,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_groups_sort ON groups(sort_order, created_at);
  CREATE INDEX IF NOT EXISTS idx_groups_ns_ext ON groups(namespace, external_id);
  CREATE INDEX IF NOT EXISTS idx_links_group_sort ON links(group_id, sort_order, created_at);
  CREATE INDEX IF NOT EXISTS idx_links_ns_ext ON links(namespace, external_id);
  CREATE INDEX IF NOT EXISTS idx_links_health ON links(health_enabled);
  CREATE INDEX IF NOT EXISTS idx_api_keys_hash ON api_keys(token_hash);
  CREATE INDEX IF NOT EXISTS idx_servers_sort ON servers(sort_order, created_at);
  CREATE INDEX IF NOT EXISTS idx_ssh_snippets_sort ON ssh_snippets(sort_order, created_at);
  CREATE INDEX IF NOT EXISTS idx_ssh_audit_created ON ssh_audit_logs(created_at DESC);
`);

export const db = drizzle(sqlite, { schema });
