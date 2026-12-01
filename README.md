# win-explorer

> 让 Antigravity 在 Windows 上做到「看到文件，就能找到文件」。

Antigravity 的 Agent 写完文件后，对话里留下的只是一串无法直接打开的路径。win-explorer 把这些路径变成可以操作的文件列表：在对话里或侧边栏双击任意一项，Windows 资源管理器就会打开它所在的文件夹并选中它。插件不依赖任何 npm 包，也不要求安装 Node.js。

## 为什么需要它

在 Windows 上使用 Antigravity 时会遇到几个具体问题：

- 对话里的文件链接只能复制，不能直接跳到资源管理器。
- Agent 的产出（Artifacts）存放在 `%USERPROFILE%\.gemini\antigravity\brain\<会话 UUID>\` 下，目录名是一串 UUID，按会话找文件很费劲。
- `.md`、`.ts` 这类文件在 Windows 上经常没有合适的默认程序：双击要么弹出「选择应用」，要么被视频播放器之类的程序接管（`.ts` 在很多电脑上被当作 MPEG 视频文件）。
- 带中文、空格、`&`、`%` 的路径在复制、粘贴和命令行之间来回转换时很容易出错。

## 功能

### 对话里的文件卡片

- Agent 完成任务时调用 `attach_file_card`，在回复中插入一张文件列表卡片。标题下方只显示一次共同的文件夹和统计（如「3 个文件 · 1 新建 · 2 修改」），每行只显示文件名、相对路径、大小和修改时间；Agent 的产出文件显示它的摘要，不显示 UUID 路径。
- Agent 用 `created` / `modified` 参数告诉卡片哪些文件是新建的、哪些是改过的，对应的行会标上「新建」「修改」。
- **双击**某一行：资源管理器打开所在目录并选中该文件。**单击文件名**：在 Antigravity 侧栏中预览。
- 「定位」「打开」「复制路径」平时收起，鼠标移到行上、选中或用键盘聚焦时才出现，让卡片保持安静；触屏设备上始终显示。操作成功后该行会闪一下绿色，不存在的路径会被标记出来。
- 插件带有一条常驻规则（`rules/AGENTS.md`），Agent 产出文件后会自动附上卡片，不需要每次提醒。

### 侧边栏「文件定位」

- **产出**页：顶部是所有会话里最近生成的文件，下方按会话标题列出全部会话，当前会话置顶。标题读自 Antigravity 本地的 `conversation_summaries.db`。进入某个会话后，可以看到它的 Artifacts（附带 Agent 写的摘要）、上传的文件和 scratch 草稿。
- **文件**页：带面包屑导航的目录浏览器，快捷入口包括最近工作区、主目录、桌面、下载、文档、各磁盘和收藏夹。支持筛选、排序和显示隐藏文件，路径栏可以直接粘贴路径或 `file://` 链接，也能一键在资源管理器中打开当前文件夹。

### 打开文件的策略（`open_path`）

| 文件类型 | 打开方式 |
| --- | --- |
| 文件夹 | 资源管理器 |
| 有默认关联的文档（PDF、图片、Office 文件等） | 系统默认程序 |
| 没有关联的文本文件（如 `.md`、`.json`） | 依次尝试 Antigravity IDE、VS Code、记事本 |
| 源代码和脚本（`.ts`、`.py`、`.ps1`、`.bat` 等） | 始终用编辑器打开，绝不执行 |
| `.exe`、`.msi`、`.lnk` 等可执行文件 | 只在资源管理器中定位，不运行 |

是否「有默认关联」通过查询注册表判断（先查 `UserChoice`，再查 `HKCR`），结果会缓存。

### 路径兼容

普通 Windows 路径、`file:///D:/%E4%B8%AD%E6%96%87/...`、正斜杠写法、`~`、`%USERPROFILE%`、`/mnt/c/...`、`/c/...`，以及带 `:行号` 或 `#L10` 后缀的路径都能识别。所有系统调用都以参数数组传递，不拼接命令行字符串。

## 安装

前提：已安装 Antigravity。Node.js 可有可无；没有时会用 Antigravity 自带的运行时（`Antigravity.exe` + `ELECTRON_RUN_AS_NODE`）。

```powershell
git clone https://github.com/siriuslee514-beep/win-explorer.git
cd win-explorer
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

脚本把插件复制到 `%USERPROFILE%\.gemini\config\plugins\win-explorer`。Antigravity 会**自动发现**该目录，无需重启或注册，MCP 服务名为 `win-explorer_explorer`。

**运行时选择**（`-Runtime auto`，默认）：Antigravity 作为图形界面程序，只继承注册表里的 PATH，看不到 nvm、fnm 等工具在终端里临时加的路径。

- `node.exe` 所在目录在注册表 PATH（用户或系统）中：写入 `"command": "node"`，升级 Node 后也不用改。
- 否则使用 Antigravity 自带的运行时（`Antigravity.exe` + `ELECTRON_RUN_AS_NODE=1`），这和 Antigravity 自己的 `agy-node.cmd` 做法相同，完全不需要安装 Node。
- 也可以用 `-Runtime node` 或 `-Runtime antigravity` 强制指定。

其他：

- 开发时用 `install.ps1 -Link` 建立目录联接，改完源码后执行 `node scripts/build.mjs` 即可，重新打开视图就会生效。
- 卸载：`install.ps1 -Uninstall`，或在 Antigravity 的 Customizations 页面里关闭或卸载。
- 改了 `server/index.mjs` 后，需要在 **MCP Servers** 设置里重启 `win-explorer_explorer`（已运行的服务进程会继续使用旧代码）。

## 使用

- **聊天里**：让 Agent 生成文件即可，回复末尾会自动附上文件卡片。也可以直接说「把这次生成的文件用卡片列出来」。
- **侧边栏**：在侧边栏「+」菜单中选择「**文件定位**」，或从左侧栏打开全屏视图。
- **项目级规则**（可选）：把 `examples/.agents/rules/show-file-card.md` 复制到项目的 `.agents/rules/` 目录（`trigger: always_on`），这个项目里新开的会话也会自动附上卡片。

### 交互说明

| 操作 | 效果 |
| --- | --- |
| 双击文件行 | 在资源管理器中弹出并选中该文件 |
| 双击文件夹行 | 聊天卡片：打开文件夹（可在设置中改为「在上级目录中选中」）；侧边栏：进入该文件夹 |
| 单击文件名 / 空格键 | 在 Antigravity 侧栏预览；宿主不支持时改用「打开」 |
| 定位 / 打开 / 路径 | 选中文件 / 用合适的应用打开 / 复制完整路径；成功后该行会闪一下绿色 |
| ✎ / ⧉（侧边栏路径栏） | 编辑路径 / 在资源管理器中打开当前文件夹 |
| 📎（侧边栏） | 把文件作为上下文附加到下一条消息 |
| 键盘 | ↑↓ 选择，Enter 执行双击动作，Backspace 返回上一级，Ctrl+L 编辑路径，/ 筛选，Ctrl+C 复制路径，F5 刷新 |

## 工具一览

| 工具 | 可见性 | 作用 |
| --- | --- | --- |
| `attach_file_card` | 模型 | 在消息流中渲染文件卡片（`ui://win-explorer/file-card.html`）。参数 `created`（标「新建」）/ `modified`（标「修改」）/ `paths` / `directory` / `conversation_id` / `title` / `base_dir`，全部可选；都不传时展示**当前会话**的产出（无法识别时为最近会话）；`conversation_id: "recent"` 展示所有会话里最近的产出 |
| `open_locator_panel` | 模型 + 入口 | 侧边栏 / 全局「文件定位」视图（`ui://win-explorer/locator-panel.html`），声明了 `aux_pane` 和 `global` 两个 entrypoint |
| `select_in_explorer` | 模型 + 界面 | `explorer.exe /select,"<path>"` |
| `open_path` | 模型 + 界面 | 按上面的策略打开文件或文件夹 |
| `browse_folder` `list_locations` `list_conversations` `list_artifacts` `resolve_path` `copy_text` `get_state` `set_state` | 仅界面 | 供视图调用，`_meta.ui.visibility = ["app"]`，模型看不到 |

## 实现要点

**一次双击的完整路径。** 视图运行在 Antigravity 为每个 MCP App 创建的隔离 iframe 中，用户双击后通过 `postMessage` 发出 `tools/call select_in_explorer`；Antigravity 把这次调用转交给本插件的 MCP 服务（stdio 上的 JSON-RPC）；服务端规范化路径、确认文件存在后执行资源管理器。文件不存在时会退而打开最近一级存在的上级目录。

**`explorer.exe` 的引号问题。** `explorer /select` 要求引号出现在逗号之后（`/select,"C:\a b\c.md"`），Node 默认的参数转义做不到这一点，所以用 `spawn` 加 `windowsVerbatimArguments` 原样传参，同样不经过 `cmd.exe`。复制路径用的是 `clip.exe`，写入 UTF-16LE 且不带 BOM，否则 BOM 会被当成一个字符留在剪贴板里。

**零依赖的视图。** 没有使用 MCP Apps SDK。`src/shared/bridge.js` 里手写了视图端协议：`ui/initialize` 握手、接收 `tool-input` / `tool-result`、回应宿主的 `ping`、上报 `size-changed`、跟随 `host-context-changed` 切换深浅色。`scripts/build.mjs` 把共享的样式、图标和桥接代码内联进 `dist/*.html`，以满足宿主默认的 CSP（禁止外部脚本和样式）。开发中遇到的两个宿主限制：沙箱 iframe 会拦截表单提交，所以路径输入框直接处理回车，不用 `<form>`；屏幕外的 iframe 会被 Chromium 暂停渲染，`ResizeObserver` 不触发，所以每次渲染后都会同步测量并上报高度。

**会话数据。** 会话标题通过 Node 内置的 `node:sqlite` 以只读方式读取 `conversation_summaries.db`，最近工作区也来自同一张表的 `workspace_uris` 字段。「当前会话」来自 Antigravity 在每次工具调用里附带的 `_meta`：`antigravity.google/conversation_id` 和 `antigravity.google/artifacts_dir`。实测 Antigravity 不会给 MCP 服务进程传 `ANTIGRAVITY_*` 环境变量，所以环境变量只作为最后的兜底。当前会话还没有产出时，卡片会如实显示「本会话还没有产出文件」，而不是拿别的会话的文件充数；只有完全拿不到会话信息时，才退回「最近一个会话」。

**状态与诊断。** 用户偏好（收藏夹、隐藏文件、双击文件夹的行为、打开方式）保存在 `${PLUGIN_DATA}/state.json`，写入时串行化并通过临时文件原子替换。服务启动时会写 `${PLUGIN_DATA}/runtime.json`，记录运行时版本、工作目录、收到的 `ANTIGRAVITY_*` 环境变量和工具调用的 `_meta` 键名。其中只有会话 ID、目录路径等白名单变量会记录取值，其余变量（包括 CSRF token）只记名称。

## 项目结构

插件运行所需的文件（`install.ps1` 只复制这些）：

| 路径 | 说明 |
| --- | --- |
| `plugin.json` | 插件元数据：显示名、简介、Logo、示例提示词 |
| `mcp_config.json` | 告诉 Antigravity 如何启动 MCP 服务；安装时会按所选运行时重新生成 |
| `server/index.mjs` | MCP 服务：工具定义、UI 资源、Windows 文件操作、会话数据读取 |
| `dist/file-card.html` | 构建产物：对话里的文件卡片 |
| `dist/locator-panel.html` | 构建产物：「文件定位」面板 |
| `rules/AGENTS.md` | 插件启用时常驻的 Agent 规则 |
| `assets/logo.svg` | 图标 |
| `bin/win-explorer-server.cmd` | 在终端里手动启动 MCP 服务，便于排查问题 |
| `examples/.agents/rules/show-file-card.md` | 可复制到项目里的工作区规则 |

开发用的文件：

| 路径 | 说明 |
| --- | --- |
| `src/file-card.html`、`src/locator-panel.html`、`src/shared/` | 视图源码；`shared/` 是两者共用的主题、图标、工具函数和协议桥 |
| `scripts/build.mjs` | 把 `src/` 打包成 `dist/` 下的单文件 HTML |
| `scripts/smoke-test.mjs` | 通过 stdio 驱动 MCP 服务的自动化测试 |
| `scripts/dev-host.mjs` | 模拟 Antigravity 宿主，用于在浏览器里调试视图 |
| `install.ps1` | 安装、开发联接、卸载 |

## 开发与测试

```powershell
node scripts/build.mjs                  # 生成 dist/*.html
node scripts/smoke-test.mjs             # 通过 stdio 驱动 MCP Server 的冒烟测试
node scripts/dev-host.mjs 5199 --dry-run  # 模拟 Antigravity 宿主：http://localhost:5199
```

- `dev-host.mjs` 实现了宿主侧协议：沙箱 iframe 加默认 CSP、握手、`tools/call` 可见性检查、内嵌卡片高度（上限 800px）、深浅色切换。可以不打开 Antigravity 直接调试界面。加 `--simulate-conversation` 可以模拟宿主传入当前会话 ID。
- 设置环境变量 `WIN_EXPLORER_DRY_RUN=1`（即 `--dry-run`）后，服务端只记录将要执行的命令行，不会真的打开窗口。
- 直接用浏览器打开 `dist/*.html` 会显示演示数据，方便检查布局。

## 故障排查

| 现象 | 检查 |
| --- | --- |
| 插件列表里没有它 | `%USERPROFILE%\.gemini\config\plugins\win-explorer\plugin.json` 是否存在 |
| 卡片位置显示报错 | MCP Servers 设置里 `win-explorer_explorer` 是否在运行；查看它的日志（stderr） |
| 侧边栏「+」菜单里没有「文件定位」 | 重启 `win-explorer_explorer`，让宿主重新读取工具列表 |
| 资源管理器窗口出现在后面 | 这是 Windows 的前台窗口限制，任务栏会闪烁提示；点击即可 |
| 会话只显示 ID 没有标题 | 运行时没有 `node:sqlite`（Node < 22.5）；升级 Node，或用 `install.ps1 -Runtime antigravity` 改用 Antigravity 自带运行时 |
| 没有「当前会话」标记，卡片显示的是别的会话 | 查看 `plugin_data\win-explorer\runtime.json`：`callMeta.keys` 里应有 `antigravity.google/conversation_id`，`callMeta.conversation` 应是当前会话 ID。如果为空，说明这个版本的 Antigravity 没有传会话信息，插件会退回「最近一个会话」 |
| MCP 服务启动失败（找不到 node） | 重新运行 `install.ps1`（自动模式会改用 Antigravity 自带运行时），或用 `-Runtime antigravity` 强制指定 |

## 安全说明

- 插件只读写自己数据目录里的 `state.json` 和 `runtime.json`，不修改、不删除任何用户文件。
- 「打开」永远不会执行代码：`.py/.js/.ps1/.bat` 等脚本用编辑器打开；`.exe/.msi/.lnk` 等只在资源管理器中定位。
- 读取 Antigravity 会话数据库时使用只读模式。

## 作者与维护

本项目由作者全权负责开发与维护。

Copyright © 2026 sorenli. 保留所有权利。
