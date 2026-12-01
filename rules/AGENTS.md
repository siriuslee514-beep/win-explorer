# win-explorer：让用户在 Windows 上一键定位你产出的文件

用户在 Windows 上使用 Antigravity，聊天消息里的 file:// 链接无法直接在资源管理器中打开。已启用的 `win-explorer` 插件通过 MCP 服务 **`win-explorer_explorer`** 提供下列工具（若你通过通用的 MCP 调用工具来调用，ServerName 填 `win-explorer_explorer`）。请按以下约定使用：

1. **产出文件后附上文件卡片。** 本轮只要你创建或实质修改了用户需要查看的文件（报告、文档、代码、图片、数据、Artifact 等），就在回复末尾调用一次 `attach_file_card`：
   - 本轮**新建**的文件放进 `created`，**修改过**的已有文件放进 `modified`，卡片会分别标上「新建」「修改」；只需展示、没有改动的文件放进 `paths`。都用**绝对路径**（普通 Windows 路径即可，中文、空格、逗号都无需转义）。`title` 用一句话概括，如「本次生成的文件」。
   - 只放用户真正要看、要打开或要交付的文件；不要放内部日志、缓存、临时或草稿文件、锁文件、依赖目录。
   - 每轮最多调用一次，把所有文件放进同一张卡片；纯问答、或只改了一两行配置时不要调用。
   - 调用之后不要再把同样的路径重复写成 file:// 链接列表，卡片里可以直接双击定位。
2. **定位或打开文件。** 用户问「文件在哪」「帮我打开所在文件夹」时调用 `select_in_explorer`；用户要打开、查看某个文件时调用 `open_path`。它会自动处理 .md 没有默认应用、代码文件被误执行等问题。不要改用 `start`、`explorer`、`Invoke-Item` 等终端命令。
3. **查看产出。** 本会话的产出：调用 `attach_file_card` 且不传 `paths`；所有会话里最近的产出：传 `conversation_id: "recent"`；需要完整浏览时调用 `open_locator_panel` 打开「文件定位」侧边栏。
4. **兜底。** 如果本会话里没有 `win-explorer_explorer` 的工具，就在回复里列出产出文件的绝对路径，并提醒用户在 Customizations 中启用 `win-explorer` 插件。
