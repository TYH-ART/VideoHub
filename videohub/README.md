# VideoHub 本地扫描与播放工具

VideoHub 是独立于 Immich 主服务与数据库的**独立入口**本地短视频浏览方案，仅依赖 Python 3.11+ 标准库与独立前端静态构建（`web/videohub/dist`）：

- **独立入口**：不修改也不依赖 Immich 后端服务，分为第一阶段离线只读扫描（`videohub_scan`）与第二阶段本地只读 HTTP 播放服务（`videohub_serve`）。
- **仅本机**：服务端强制绑定 `127.0.0.1`，校验 `Host` 防 DNS rebinding、不开 CORS，仅本机同源访问。
- **无转码**：通过单 `Range` 分块流式读取直接播放 `.mp4` / `.mov` 原片。
- **手机视口**：前端面向手机竖屏滑动切换播放体验。
- **收藏本机浏览器存储**：收藏/互动状态保存在本机浏览器存储中，绝不回写源媒体目录或第一阶段 JSONL 索引。

## 第一阶段：`videohub_scan` 离线只读扫描

将多来源视频元数据统一导出为只读 JSONL 索引，并输出分来源统计与缺失报告。

### 支持来源与规则

- **抖音 (`douyin/douyin/data/{点赞,收藏}/视频/数字ID.mp4`)**
  - 按字符串视频 ID 合并 `点赞` 与 `收藏` 目录中的重复视频，保留所有 `relative_paths` 与 `dir_sources`。
  - 只读解码 `douyin/douyin/data/.appdata/db_*.js` 中 `window.<变量>_base64="H4s..."`（Base64 + Gzip + JSON），关联 `videos`、`texts`、`authors`、`qualities`、`likes.masterList`、`bookmarked.masterList`（作者昵称、文案、发布时间、点赞数等）。
  - 缺失或损坏的 JS 库与字段会记录缺失统计，但始终保留磁盘上的视频记录。
- **B站 (`bilibili/`)**
  - 递归扫描 `.mp4`，在同目录及其子目录 `yuanshuju`、`yaunshuju` 中查找 `<主名>.元数据.nfo` 或 `<主名>.nfo`。
  - 仅当匹配结果**唯一**时解析 XML（提取 `title`、`plot`、`premiered`、`tag` 与 `role` 为 `UP主` 的 `actor/name`）。
  - 拒绝包含 `<!DOCTYPE` 或 `<!ENTITY` 的不安全 XML；严格解析失败时仅在内存中转义裸 `&`（排除已有实体）和后接 `)` 的裸 `<`（颜文字）后重试解析，绝不修改原始文件。
- **YouTube (`youtube/`) 与 AIGC (`AIGC/`)**
  - 递归扫描 `.mp4` 与 `.mov` 文件。
- **安全与过滤**
  - 排除 `图文`、`链接` 目录及相关图片/文本/网页链接文件。
  - 统一跳过所有符号链接目录与文件（含 `.appdata`、NFO 与视频）。
  - 必须显式指定 `--output`，且经 `resolve()` 校验必须位于源目录和仓库之外、且仅新建不覆盖。

### 扫描命令

在仓库的 `videohub/` 目录执行：

```bash
python3 -m videohub_scan --source /path/to/media_root --output /path/outside/output.jsonl
```

## 第二阶段：`videohub_serve` 本地只读播放服务

基于 `ThreadingHTTPServer` 与 Python 3.11+ 标准库实现的本地同源播放后端，只读消费第一阶段 JSONL 索引，同时托管独立的静态前端构建产物（默认对接 `../web/videohub/dist`）。

### 启动参数

```bash
cd videohub
python3 -m videohub_serve \
  --source /path/to/media_root \
  --index /path/outside/output.jsonl \
  --web ../web/videohub/dist \
  --port 8000
```

- `--source`：只读媒体根目录（必须为存在的非符号链接目录）。
- `--index`：第一阶段生成的只读 JSONL 索引文件（必须为存在的非符号链接普通文件）。
- `--web`：前端独立静态构建产物目录（如 `../web/videohub/dist`）。
- `--port`：本地监听端口（默认 `8000`，仅绑定 `127.0.0.1`）。

### HTTP 接口约定

- `GET /api/feed`（支持 `HEAD`）：同源返回 JSON 数组，每项包含且仅包含 `{id, source, title, author, description, tags, published_at, like_count}`。其中 `id` 为含冒号的索引字符串，`source` 为 `douyin` / `bilibili` / `youtube` / `aigc` 之一，其余字段允许为空，绝不返回任何文件系统路径。
- `GET /api/video/<encodeURIComponent(id)>`（支持 `HEAD`）：按索引顺序校验 `relative_paths` 并返回原片流（不转码）：
  - 首选路径缺失或不可用时自动回退至后续可用备份路径。
  - 支持单 `Range` 请求（含 `bytes=start-end`、`bytes=start-` 与后缀 `bytes=-suffix`），正确返回 `206 Partial Content` / `416 Range Not Satisfiable`、`Content-Range`、`Accept-Ranges: bytes`、`Content-Length` 及 `video/mp4` / `video/quicktime` 类型。
  - 分块流式读取（64 KiB），安全处理客户端中途断开连接。
- 静态构建托管：仅提供 `--web` 下的 `/`（`index.html`）、`/index.html` 与 `/assets/*` 常规文件，不提供目录列表。

### 安全与隐私设计

- **仅限本机回环**：强制绑定 `127.0.0.1`，不提供对外网或局域网网卡监听选项。
- **防 DNS Rebinding**：严格校验 `Host` 请求头仅允许 `127.0.0.1` 或 `localhost`（含匹配端口），异常 `Host` 一律返回 `403`。
- **同源隔离**：不启用 CORS（不返回 `Access-Control-Allow-Origin`），并返回 `Cross-Origin-Resource-Policy: same-origin` 与 `X-Content-Type-Options: nosniff`。
- **路径与文件校验**：拒绝路径穿越、`\`、空字节、符号链接、FIFO/设备文件与目录；媒体读取限定在四个来源目录（`douyin` / `bilibili` / `youtube` / `aigc`）及 `.mp4` / `.mov` 常规文件；防止从源目录或仓库根意外暴露其他文件。
- **零私人数据日志**：不向日志输出请求路径、视频 ID、标题、作者或本地磁盘路径。

## 第一阶段与第二阶段配合及前端联调流程

1. **第一阶段离线扫描生成只读索引**：使用 `videohub_scan` 扫描 `--source` 媒体目录，在源目录与仓库之外生成 JSONL 索引文件（`--output`）。
2. **构建独立前端与前端校验**（仓库根已按 Immich 安装依赖后）：

```bash
cd web/videohub
mise run --skip-tools check
mise run --skip-tools test:unit
mise run --skip-tools test:e2e
mise run --skip-tools build
```

执行 `mise run --skip-tools build` 后将在 `web/videohub/dist` 生成独立静态构建产物。
3. **第二阶段启动本地同源播放服务**：传入第一阶段 `--index`、只读 `--source` 与 `--web ../web/videohub/dist` 启动 `videohub_serve`（默认监听 `http://127.0.0.1:8000`）。
4. **本机 Chrome 冒烟测试**：服务启动后另开终端执行：

```bash
cd web/videohub-qa
VIDEOHUB_URL=http://127.0.0.1:8000 mise run --skip-tools smoke
```

## 运行测试与 mise 任务

```bash
cd videohub
mise run test
mise run typecheck
mise run scan -- --source /path/to/media_root --output /path/outside/output.jsonl
mise run serve -- --source /path/to/media_root --index /path/outside/output.jsonl --web ../web/videohub/dist --port 8000
```

也可直接用标准库运行测试：

```bash
cd videohub
python3 -m unittest discover -s tests -v
```
