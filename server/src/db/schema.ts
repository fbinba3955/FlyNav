import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  username: text('username').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const groups = sqliteTable('groups', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  icon: text('icon').notNull().default(''),
  viewMode: text('view_mode').notNull().default('card'),
  visibility: text('visibility').notNull().default('public'),
  sortOrder: integer('sort_order').notNull().default(0),
  namespace: text('namespace'),
  externalId: text('external_id'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const links = sqliteTable('links', {
  id: text('id').primaryKey(),
  groupId: text('group_id')
    .notNull()
    .references(() => groups.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  externalUrl: text('external_url').notNull().default(''),
  internalUrl: text('internal_url').notNull().default(''),
  icon: text('icon').notNull().default(''),
  cardSize: text('card_size').notNull().default('1x1'),
  visibility: text('visibility').notNull().default('public'),
  openTarget: text('open_target').notNull().default('_blank'),
  tags: text('tags').notNull().default('[]'),
  sortOrder: integer('sort_order').notNull().default(0),
  clickCount: integer('click_count').notNull().default(0),
  healthEnabled: integer('health_enabled').notNull().default(0),
  namespace: text('namespace'),
  externalId: text('external_id'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const apiKeys = sqliteTable('api_keys', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  tokenPrefix: text('token_prefix').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  scopes: text('scopes').notNull().default('["read"]'),
  expiresAt: text('expires_at'),
  lastUsedAt: text('last_used_at'),
  revokedAt: text('revoked_at'),
  createdAt: text('created_at').notNull(),
});

export const healthChecks = sqliteTable('health_checks', {
  linkId: text('link_id')
    .primaryKey()
    .references(() => links.id, { onDelete: 'cascade' }),
  status: text('status').notNull().default('unknown'),
  latencyMs: integer('latency_ms'),
  httpStatus: integer('http_status'),
  errorMessage: text('error_message'),
  checkedAt: text('checked_at').notNull(),
});

export const siteSettings = sqliteTable('site_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const servers = sqliteTable('servers', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  host: text('host').notNull(),
  port: integer('port').notNull().default(22),
  username: text('username').notNull().default('root'),
  region: text('region').notNull().default('LAN'),
  authType: text('auth_type').notNull().default('password'),
  secretEncrypted: text('secret_encrypted').notNull().default(''),
  passphraseEncrypted: text('passphrase_encrypted'),
  tags: text('tags').notNull().default('[]'),
  sortOrder: integer('sort_order').notNull().default(0),
  monitorEnabled: integer('monitor_enabled').notNull().default(1),
  lastStatus: text('last_status').notNull().default('unknown'),
  lastMetricsJson: text('last_metrics_json'),
  lastError: text('last_error'),
  lastCheckedAt: text('last_checked_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const sshSnippets = sqliteTable('ssh_snippets', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  command: text('command').notNull(),
  category: text('category').notNull().default('general'),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: text('created_at').notNull(),
});

export const sshAuditLogs = sqliteTable('ssh_audit_logs', {
  id: text('id').primaryKey(),
  serverId: text('server_id').notNull(),
  serverName: text('server_name').notNull(),
  username: text('username').notNull(),
  action: text('action').notNull(),
  command: text('command').notNull().default(''),
  exitCode: integer('exit_code'),
  createdAt: text('created_at').notNull(),
});

export type UserRow = typeof users.$inferSelect;
export type GroupRow = typeof groups.$inferSelect;
export type LinkRow = typeof links.$inferSelect;
export type ApiKeyRow = typeof apiKeys.$inferSelect;
export type HealthCheckRow = typeof healthChecks.$inferSelect;
export type SiteSettingRow = typeof siteSettings.$inferSelect;
export type ServerRow = typeof servers.$inferSelect;
export type SshSnippetRow = typeof sshSnippets.$inferSelect;
export type SshAuditLogRow = typeof sshAuditLogs.$inferSelect;
