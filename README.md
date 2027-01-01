# MotivaCap

一款**本地优先（Local-First）、跨平台**的循环灵感卡组与自由思考画布工具，支持 **macOS · Windows · Android** 及浏览器预览。

基于 **Tauri 2.0 + React 19 + TypeScript + Vite 6 + Tailwind CSS v4 + TipTap + Zustand + SQLite** 构建。

## 核心特性

### 1. 三大核心视图
- **单卡循环刷流（Roll Feed）**：
  - 沉浸式上下刷卡，默认**等概率袋装乱序洗牌**（Fisher-Yates，一轮内无重复、跨轮首尾不重复），支持一键切换顺序循环。
  - 支持**自定义卡组分组（Roll Groups）**、可调秒数**自动轮播**（Android 端自动防熄屏）及长文渐隐折叠 + 全屏阅读器。
- **全库混刷瀑布流（Masonry Feed）**：
  - 双列错落卡片瀑布流，突出标题密度与视觉节奏，支持按标签筛选及轻量圆形下拉刷新洗牌。
- **自由思考画布（Thinking Canvas）**：
  - **平等卡片 + 双向链接**：在无限画布上自由拖拽排布卡片，从边缘拖出贝塞尔连线建立双链，并与正文 `[[双链]]` 自动同步；单卡底部胶囊支持顺藤摸瓜漫游。
  - **8 色唯一思考分区（Thinking Zones）**：内置 8 种高辨识度唯一色相分区框，支持自定义命名、自适应内容扩缩与防碰撞避让（保留四边/四角手动留白微调，空分区自动移除）；支持在卡片上（顶部操作条 / 彩色横杠 / 多选批量条）直接平铺选择 8 色归类，卡片标题横杠、侧边栏圆点与双链胶囊自动继承所属分区色，支持按分区聚光筛选。
  - **框选多选与批量拖拽**：空白处左键拉框或 `Shift / Cmd` 点选多卡，批量移动并实时更新连线；支持 `15%–250%` 自由输入缩放百分比并保持文字高清锐利。
  - **画布自动漫游轮播（Canvas Auto-Tour）**：支持**脉络漫游**（沿双链部分有序游走 + 跨簇随机跳转）与**全图随机**双模式，自适应远近运镜与聚光高亮，随时点击卡片阅读或手动接管。

### 2. 系统级极速新建卡片（Quick Capture） & Unsorted 收集框
- **桌面端（macOS / Windows）**：支持菜单栏/系统托盘常驻与全局快捷键（默认 `Option/Alt + Shift + Space`，设置内可自定义录制），在任意软件中 `< 50ms` 瞬弹无边框置顶速记窗——单行标题 `Enter` 秒存、`Tab` 展开补正文、支持 `Cmd/Ctrl + V` 粘贴截图，提交后自动隐藏并归还焦点。
- **Android 端（适配 OriginOS 6 / Android 14–16）**：提供**右上角下拉控制中心磁贴**与 **Flomo 风格桌面小组件**，零 WebView 冷启动 `< 100ms` 弹出原生透明速记框，离线秒存本地收件箱并自动合并同步。
- **画布专属 `Unsorted` 收集框**：系统级速记卡片统一收集于中性灰 `Unsorted` 框（不占用 8 色大类配额），自适应扩缩且清空后自动移除。

### 3. Obsidian 风格右侧文档面板与 Markdown 编辑
- **右侧滑出统一读写面板**：PC 宽屏下与左侧目录栏对称并排挤压（无暗色遮罩，黄金阅读行宽），可一边操作思考画布或刷卡片流、一边在右侧读写并原地切换卡片；手机端从右侧全屏滑入。
- **无边框整页画布 + 读写模式切换（`Cmd/Ctrl + E`）**：整页从顶到底均为连续文档纸面，支持阅读模式（直接勾选待办、灯箱看图、双链跳转与返回栈）与编辑模式（TipTap 实时预览 / Markdown 源码双视图）原地切换；编辑已有卡片自动防抖静默保存。
- 支持选图、剪贴板粘贴截图、拖拽插图、全屏灯箱预览，以及拖拽 `.md` 文件批量导入（自动解析标题、标签与本地图片）。
- 支持交互式待办清单 `- [ ]`、高亮 `==文本==` 与 `[[卡片标题]]` 内部双链。

### 4. 本地优先、多主题与跨端同步
- **5 套主题配色**（Claude Code / Sepia Cafe / Notion Minimal / Linear Mono / E-Ink Paper），支持亮色 / 暗色 / 跟随系统。
- **数据主权**：Tauri 原生端使用 **SQLite + 本地 `assets/` 目录**，浏览器开发态自动降级为 IndexedDB。
- **WebDAV 跨端同步 & ZIP 备份**：内置 WebDAV 增量同步（支持 ETag 条件校验与图片资产同步）与标准 `.zip` 完整导入导出。

## 快捷键（桌面端）

| 场景 | 快捷键 | 功能 |
| :--- | :--- | :--- |
| 全局（系统级） | `Option/Alt + Shift + Space` | 任意软件中瞬弹极速新建卡片悬浮窗（支持设置自定义） |
| 全局 | `Cmd/Ctrl + K` | 打开侧边栏并聚焦全局搜索 |
| 全局 | `Cmd/Ctrl + N` | 新建灵感卡片 |
| 全局 | `Cmd/Ctrl + E` | 右侧文档面板内原地切换「阅读模式 ↔ 编辑模式」 |
| 全局 | `Cmd/Ctrl + \` | 折叠 / 展开左侧目录栏 |
| 全局 | `Esc` | 返回上一级 / 关闭浮层 / 清空画布选区或退出轮播 |
| 单卡流 | `↑` / `↓` 或 `K` / `J` | 上一张 / 下一张卡片 |
| 单卡流 | `←` | 返回双链漫游上一跳 |
| 单卡流 | `O` / `E` / `L` | 展开全文阅读 / 编辑当前卡片 / 管理双向链接 |
| 单卡流 | `Space` | 开启 / 暂停自动轮播 |
| 思考画布 | 左键拖选 / `Shift` 点选 | 框选或多选卡片并批量拖拽 |
| 思考画布 | `Space + 拖动` / 中键拖动 | 平移画布 |
| 画布轮播 | `Space` / `←` / `→` | 暂停或继续轮播 / 上一张 / 下一张 |

## 项目结构

```text
.
├── src/
│   ├── components/
│   │   ├── canvas/      # 自由思考画布、分区、连线与漫游轮播
│   │   ├── feed/        # 单卡循环流、瀑布流混刷、顶栏与卡组队列
│   │   ├── editor/      # TipTap 富文本/源码编辑器与 Markdown 导入
│   │   ├── outline/     # 侧边栏目录与回收站
│   │   ├── organize/    # 双向链接管理弹窗
│   │   ├── reader/      # 全文阅读器与图片灯箱
│   │   └── settings/    # 主题、WebDAV 同步与备份设置
│   ├── core/            # 洗牌引擎、双链图谱、画布布局/轮播、WebDAV 同步与主题
│   ├── storage/         # Tauri SQLite / Web IndexedDB 存储适配层
│   ├── store/           # Zustand 全局状态管理
│   └── types/           # 领域模型与类型定义
├── src-tauri/           # Rust 后端（WebDAV 原生请求、Markdown 导入、Android 桥接）
└── tests/               # Vitest 单元测试套件
```

## 本地开发与多端构建

```bash
# 1. 安装依赖
pnpm install

# 2. 浏览器开发预览
pnpm dev

# 3. 运行单元测试与类型/生产构建校验
pnpm test
pnpm build

# 4. 启动 / 打包 macOS 原生应用
pnpm tauri dev
pnpm tauri build

# 5. 在 macOS 上交叉编译 Windows x64（需安装 cargo-xwin 与 LLVM）
pnpm tauri build --runner cargo-xwin --target x86_64-pc-windows-msvc --no-bundle

# 6. 构建 Android APK（需配置 JAVA_HOME / ANDROID_HOME / NDK_HOME）
pnpm tauri android build --apk --target aarch64
```

> Release 签名证书（`*.jks` / `*.keystore`）与打包产物（`.dmg` / `.exe` / `.apk`）已通过 `.gitignore` 排除在代码仓库之外，安装包统一通过 GitHub Releases 分发。
