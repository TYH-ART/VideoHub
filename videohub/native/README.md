# VideoHub

基于上游 [Immich](https://github.com/immich-app/immich) 的独立本地测试编排（`name: videohub-native`），包含 `server`、`database`、`redis` 三个服务，使用独立命名卷隔离数据，不设置 `container_name`，仅监听本机 `http://127.0.0.1:18474`。

## 路径与镜像说明

- **前端静态资源**：仓库 `web` 构建产物位于 `web/build`（含 `.csp.json`），`immich-server` 容器内默认读取 `/build/www`，已只读挂载 `../../web/build:/build/www:ro`。
- **抖音媒体只读挂载**：仅将 `${VH_DOUYIN_DATA}/点赞/视频` 与 `${VH_DOUYIN_DATA}/收藏/视频` 分别只读挂载到 `/videohub/douyin/liked` 与 `/videohub/douyin/bookmarked`，不改动原始媒体。
- **可覆盖镜像**：
  - `VH_SERVER_IMAGE`（默认 `ghcr.io/immich-app/immich-server:v4.0.1`）
  - `VH_DB_IMAGE`（默认 `ghcr.io/immich-app/postgres:19-vectorchord1.5.0`）
  - `VH_REDIS_IMAGE`（默认 `docker.io/valkey/valkey:9@sha256:3add1a336a920ea54770a001ab6feb3da5fceea96a40373a3a2cd469b815f0b7`）
- **数据库向量扩展**：固定 `DB_VECTOR_EXTENSION=vectorchord`。

## 运行前准备

1. 确认仓库 `web/build` 已构建完成。
2. 在 shell 中导出必填环境变量（密码不写入仓库文件）：

```bash
export VH_DB_PASSWORD='<数据库密码>'
export VH_DOUYIN_DATA='/path/to/douyin/data'
```

如需指定本地镜像，可额外导出 `VH_SERVER_IMAGE`、`VH_DB_IMAGE`、`VH_REDIS_IMAGE`。

## 启动与停止

```bash
docker compose -f videohub/native/compose.yaml up -d
```

停止实例：

```bash
docker compose -f videohub/native/compose.yaml down
```

## 首次导入前配置与接入流程

本实例不使用锁定设置的 `IMMICH_CONFIG_FILE` 或 `IMMICH_CONFIG_*` 环境变量，保留默认管理员注册与用户管理功能：

1. **生成第 1 阶段只读 JSONL 索引**：在 `videohub/` 目录执行离线扫描（输出文件须位于源目录和仓库之外）：

```bash
cd videohub
python3 -m videohub_scan --source /path/to/media_root --output /path/outside/output.jsonl
```

2. **注册管理员并修改空库系统配置（首次导入前必做）**：
   - 访问 `http://127.0.0.1:18474` 注册首个管理员（或调用 `POST /api/auth/admin-sign-up`）并登录获取凭据。
   - 首次导入媒体前，通过 `GET /api/admin/config` 拉取配置并在修改后调用 `PUT /api/admin/config` 落库：
     - `ffmpeg.transcode`: `"disabled"`（首次导入前必须关闭视频转码，保证原片直出）
     - `machineLearning.enabled`: `false`（关闭机器学习）
     - `map.enabled`: 按需设置（离线或不需要地图功能时设为 `false` 关闭外部地图请求）
3. **创建外部库并扫描入库**：在 Immich 中创建外部库，路径指向 `/videohub/douyin/liked` 与 `/videohub/douyin/bookmarked`，执行扫描并记录对应外部库的 UUID（`libraryId`）。
4. **同步抖音元数据（先预览再写入）**：
   - 先执行预览（默认只回滚统计，不写入数据库）：

```bash
python3 videohub/native/sync_douyin.py \
  --index /path/outside/output.jsonl \
  --library-id <library_uuid>
```

   - 核对输出的 `[index]` 与 `[db]` 统计（`matched`、`skipped_existing`、`eligible`）无误后，追加 `--apply` 写入 `asset_exif`：

```bash
python3 videohub/native/sync_douyin.py \
  --index /path/outside/output.jsonl \
  --library-id <library_uuid> \
  --apply
```

## 增量更新说明

当新增或更新本地抖音媒体后，按以下顺序更新即可：

1. 重新运行 `python3 -m videohub_scan` 生成新的第 1 阶段 JSONL 索引文件。
2. 在 Immich 对应的外部库执行**重扫**（Scan），让新增视频入库。
3. 再次运行 `videohub/native/sync_douyin.py`，同样**先不带 `--apply` 预览**确认新增 `eligible` 数量，再带 `--apply` 写入（脚本幂等：会跳过已有非空 `description` 的资产，并标记 `lockedProperties` 防止重扫覆盖）。
