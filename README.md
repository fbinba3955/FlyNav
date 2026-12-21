# FlyNav

FlyNav 是一个面向个人和 HomeLab 的自托管导航面板，支持内外网地址切换、服务健康检查、服务器监控和 Web SSH 终端。

首次启动时导航列表为空。请先在可信网络中访问 `/admin` 创建管理员，再添加分组和网址，或在后台导入 Sun-Panel 备份。

---

## 核心特性

- **Obsidian Bento 仪表盘**：双核 Bento 顶部遥测卡 + Spotlight 极速搜索指挥舱 + Apple 风格 Quick Launch Dock + 重点 2×1 服务卡片。
- **初次使用初始化向导**：首次进入 `/admin` 创建管理员账户与密码（scrypt 哈希 + HttpOnly Cookie JWT），完成后锁定初始化接口。
- **网址智能解析**：后台添加网址时输入链接，自动抓取**网站名称、高清图标（自动缓存至本地）和简介**，并自动识别内网 IP。
- **API Key 与 OpenAPI 3.1**：后台签发带作用域（`read` / `write` / `sync` / `admin`）的 `fnk_live_...` API Key，支持通过 REST API 新增/修改/删除网址与分组，以及 `PUT /api/v1/sync` 声明式幂等同步；内置 `/docs` Scalar 交互文档。
- **Sun-Panel 迁移**：在后台上传或粘贴 Sun-Panel JSON，可填写原站地址以下载图标。仓库和 Docker 构建默认排除个人导航数据和图标缓存。
- **Docker 服务器遥测**：自动采集 CPU、内存、磁盘、Uptime、服务在线率与延迟；支持可选只读挂载读取宿主机磁盘/NAS 存储池、CPU 温度与 Docker 容器数。

---

## 本地运行（Node 22+）

```bash
# 1. 安装依赖
npm ci

# 2. 开发模式（前端 Vite :5173 + 后端 Hono :3000）
npm run dev

# 3. 生产构建与启动（单端口 :3000 同时托管前端和 API）
npm run build
npm start
```

启动后访问：
- 前台导航仪表盘：`http://localhost:3000/`
- 管理后台（初次进入创建管理员）：`http://localhost:3000/admin`
- OpenAPI 交互文档：`http://localhost:3000/docs`

---

## Docker Compose 一键部署

```bash
docker compose up -d --build
```

访问 `http://localhost:3000/admin` 完成初始化。数据库、缓存图标和自动生成的密钥保存在 `./data`，迁移时请保留整个目录，包括隐藏文件。

如需显示宿主机磁盘容量、CPU 温度或容器数量，可按需启用 `docker-compose.yml` 中的挂载。飞牛示例 `docker-compose.fnos.yml` 默认挂载 Docker 套接字，`:ro` 无法限制 Docker API 的写操作，使用前请按需调整。

---

## Open API 速查（使用后台签发的 API Key）

支持通过 `Authorization: Bearer fnk_live_xxx` 或 `X-API-Key: fnk_live_xxx` 认证：

```bash
# 1. 新增网址（支持 autoFetchMeta: true 自动抓取标题/图标/简介）
curl -X POST http://localhost:3000/api/v1/links \
  -H "Authorization: Bearer fnk_live_YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "groupId": "<groupId>",
    "title": "Grafana",
    "externalUrl": "https://grafana.example.com",
    "internalUrl": "http://192.168.1.10:3001",
    "autoFetchMeta": true
  }'

# 2. 修改网址
curl -X PATCH http://localhost:3000/api/v1/links/<linkId> \
  -H "Authorization: Bearer fnk_live_YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{"title": "Grafana 监控", "cardSize": "2x1"}'

# 3. 删除网址
curl -X DELETE http://localhost:3000/api/v1/links/<linkId> \
  -H "Authorization: Bearer fnk_live_YOUR_KEY"

# 4. 声明式幂等同步（适合 Docker / 1Panel / 脚本自动注册）
curl -X PUT http://localhost:3000/api/v1/sync \
  -H "Authorization: Bearer fnk_live_YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "namespace": "homelab-docker",
    "mode": "replace_namespace",
    "groups": [{"externalId": "svc", "slug": "services", "name": "服务", "viewMode": "bento"}],
    "links": [{"externalId": "uptime", "groupExternalId": "svc", "title": "Uptime Kuma", "internalUrl": "http://192.168.1.10:3002"}]
  }'
```
