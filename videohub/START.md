# VideoHub 使用说明

发行包包含已构建的网页、Python 扫描与预览服务、Docker Compose 配置和许可证。请在解压后的根目录运行命令。依赖 Python 3.11 及以上版本、Docker Compose 和本地视频文件。使用 GitHub 自动生成的源代码包时，须先按仓库的 mise 配置安装依赖，构建 SDK 和 web。

## 启动服务

1. 参考 [本机服务说明](native/README.md) 配置数据库密码和抖音数据目录，启动隔离的 Immich 服务。发行包已经包含 web/build。使用代理索引浏览时，无需再次把同一批文件注册为 Immich 外部库。
2. 在 http://127.0.0.1:18474 注册首位管理员。用该账号的用户 ID 作为下方 OWNER 的值。文件目录和索引目录必须分开，后者应位于媒体根目录和源码仓库之外。
3. 将下方 MEDIA 和 OWNER 替换为本机值，再在发行包根目录执行。

```sh
export MEDIA="/path/to/media"
export OWNER="your-immich-user-uuid"
export STATE="$HOME/.local/share/videohub"
mkdir -p "$STATE"
(cd videohub && python3 -m videohub_scan --source "$MEDIA" --output "$STATE/all.jsonl")
python3 videohub/native/full_preview.py --index "$STATE/all.jsonl" --root "$MEDIA" --owner "$OWNER" --state "$STATE/preferences.json"
```

打开 http://127.0.0.1:18475/home 并登录。初次使用时可先选一个小目录试运行。扫描已有目录只更新索引。添加文件会把所选文件复制到媒体库。

## 常用操作

- 左上角 V 在首页切换作者侧栏，双击更换推荐，在播放页返回首页。刷视频支持滚轮、方向键和触屏滑动。
- 右上角的上传图标可导入视频。扫描入库后，用「按文件夹归类」统一目录中的展示作者。单条设置优先，原文件不移动。
- 在头像菜单打开设置或回收站。桌面版悬停「收藏」可切换收藏夹预览，悬停「历史」可查看最近播放和进度。
- 在播放器中截取当前画面，或从卡片菜单进入选帧预览。自定义封面保存在浏览器本地。
- 抖音查重接收视频长链接或 19 位作品 ID。请先更新索引。临时文件、未解析的短链接和未入库内容无法自动比对。此版本不执行批量下载。
- 手机布局预览位于 http://127.0.0.1:18475/phone.html 。macOS 用户可在可信的家庭 Wi-Fi 下用 Node.js 22 运行下面的可选命令。脚本使用 en0 网卡和端口 18476，通过 HTTP 提供一次性扫码入口，登录仍需要 VideoHub 账号。两小时后关闭，按 Ctrl+C 可提前停止。请勿暴露到公网。

```sh
npm install --prefix web/videohub-qa --no-save --ignore-scripts qrcode@1.5.4
node web/videohub-qa/phone.mjs
```

项目使用 AGPL-3.0，完整的对应源代码见 [v1.0.0](https://github.com/TYH-ART/VideoHub/tree/v1.0.0)。
