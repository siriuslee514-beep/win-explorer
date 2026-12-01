---
trigger: always_on
description: 在本项目中完成交付后，用 win-explorer 的文件卡片列出交付的文件。
---

# 交付文件时附上文件卡片

本项目在 Windows 上开发，已启用 win-explorer 插件（MCP 服务 `win-explorer_explorer`）。

- 完成一项任务、生成或修改了需要我查看的文件时，在回复结束前调用一次 `attach_file_card`：新建的文件放进 `created`，修改过的放进 `modified`，都用绝对路径；`title` 用一句话说明内容，例如「本次修改的文件」。
- 只列交付物；日志、缓存、临时文件和依赖目录不要列。
- 卡片里已经可以直接定位文件，正文中不必再贴 file:// 链接。
- 我问某个文件在哪时用 `select_in_explorer`，要打开文件时用 `open_path`，不要用终端命令代替。
- 如果本会话里没有这些工具，就列出文件的绝对路径，并提醒我启用 win-explorer 插件。
