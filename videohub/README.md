# VideoHub 第一阶段离线扫描工具

仅依赖 Python 3.11+ 标准库的只读离线媒体扫描 CLI，将多来源视频元数据统一导出为可供后续 Immich 滑动播放使用的 JSONL，并输出分来源统计与缺失报告。

## 支持来源与规则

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

## 使用方法

在仓库的 `videohub/` 目录执行：

```bash
python3 -m videohub_scan --source /path/to/media_root --output /path/outside/output.jsonl
```

## 运行测试与 mise 任务

```bash
cd videohub
mise run test
mise run typecheck
mise run scan -- --source /path/to/media_root --output /path/outside/output.jsonl
```

也可直接用标准库运行测试：

```bash
cd videohub
python3 -m unittest discover -s tests -v
```
