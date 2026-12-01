# Workspace Freedom — 2.25.6 Preview

## 中文使用

1. 在作品中打开 **布局 → 自定义工作区**。导航旁的 **自定义常用入口** 打开同一界面；Ctrl+K 也能查找“自定义工作区”。
2. 选择章节导航所在侧、参考资料/写作工具在正文旁或下方。已有分隔线可以拖动，键盘方向键仍可调节。
3. 配置控制台所在侧和宽度。自动模式只在剩余逻辑宽度足够时并排；浮层模式不占正文宽度。控制台右上角的布局菜单和边界也可直接调整。
4. 从现有全部工具中选择最多 12 个常用入口，上移、下移或移除。不常用的功能仍在“全部创作工具”中；可以恢复默认入口。
5. 输入名称，将当前界面另存为布局。每部作品最多 12 套，可使用、重命名、明确更新或删除；原有“保存个人布局”仍保留。
6. 调整即时生效，经原有偏好保存服务持久化。界面显示真实保存状态；失败可以重试，不把失败显示为已保存。

“左/右”使用逻辑方向；RTL 界面反向。命名布局保存可见性、位置、尺寸、分栏比例与常用入口，不替换正文、固定的参考对象或标签内容，也不会发起 AI 请求。显示协写面板沿用已有的按需服务行为，不启动生成。未保存的参考表单继续由原有门禁保护。布局切换不会替换现有正文编辑器实例或重放任务。

设置存入原有按作品分隔的 preferences.json 工作区记录。已存在的项目不需迁移，旧的个人布局、主题、字体和模型配置保持兼容。备份复用原有应用偏好导出与作用域校验。

## English

Open a novel and choose **Layout → Customize workspace**, use **Customize shortcuts** in navigation, or search for it in Ctrl+K. Place chapter navigation on either logical side, and put references/writing tools beside or below the manuscript. Resize the existing boundaries with a pointer or keyboard.

The console can occupy either side, use a chosen width, and automatically reserve space only when enough logical viewport width remains. Overlay mode keeps the writing area's width. Its own placement menu and keyboard-accessible resize boundary update the same per-novel settings without resetting the task or unsent input.

Choose and order up to twelve quick navigation tools. All other tools stay in the full index. Save up to twelve named layouts per novel, apply/rename/update/remove them, and retain the original personal-layout slot. Layouts capture geometry, visibility and shortcuts, not manuscript content, a frozen reference target or model instructions.

The existing editor, split-panel library, theme tokens, i18next, scoped preferences, save feedback and backup validation are reused. No new dependency, provider request or database migration is introduced. Viewing a co-writing panel retains its existing on-demand service behavior; it does not start generation.

## Boundaries

- Panels support the listed sides and split orientations; arbitrary undocked windows or cross-window tab dragging are not implemented.
- Quick tools are shortcuts to existing pages. This release does not grant AI new permissions or define arbitrary macros.
- New strings are genuine Simplified Chinese and English; other locales use the existing fallback.
- Browser pointer/keyboard and application-zoom checks are distinct from native desktop input, physical IME and Windows system DPI.
- Historical releases remain intact. These checks never modify private manuscripts, Canon, State or global Codex configuration.

The arrangement uses the installed [react-resizable-panels Group and layout APIs](https://github.com/bvaughn/react-resizable-panels), retaining stable editor identities instead of creating a second workspace engine.
