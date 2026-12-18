# DSH 图片滚轮缩放

DeepSeek Harness（DSH）插件：给 DSH 的图片预览（ImageLightbox，点击聊天里的图片、附件图片或 Markdown 图片后打开的原始图片浮层）增加滚轮缩放能力。

## 功能

- **滚轮缩放**：鼠标放在预览中的图片上滚动滚轮，以鼠标指针位置为中心放大/缩小，范围 100%–800%。触控板双指滚动/捏合（产生 ctrl+wheel）同样支持。
- **拖动平移**：放大超过 100% 后，按住鼠标左键拖动图片可平移查看细节；拖动范围限制在预览区域内。
- **双击复位**：双击图片一键回到 100% 居中状态。
- **缩放提示**：打开预览时底部显示当前百分比小胶囊（如 `125%`），悬停提示操作方式；恢复 100% 后保持显示，关闭预览自动移除。
- **不破坏原有行为**：Esc 关闭、点击空白遮罩关闭、右上角关闭按钮、右键菜单等官方行为保持不变；只在图片元素上拦截滚轮/拖动事件。

## 实现

纯客户端插件，不修改 DSH 内置文件：

- 通过 `MutationObserver` 发现官方 `ImageLightbox` 打开的对话框（`[role="dialog"][aria-modal="true"]` 内 `stage > img` + 遮罩 + 关闭按钮结构），记录当前预览图片。
- 在 document 捕获阶段监听非 passive `wheel`，只在指针位于该预览图片上时 `preventDefault` 并应用 `transform: translate3d(tx,ty,0) scale(s)`；变换原点为左上，缩放时按指针下的图像点保持不动计算新的平移。
- 通过内联样式设置 `transform-origin:0 0`、拖动时 `pointer capture` 平移；缩放状态为单张图 1–8 倍。双击时用 160ms 过渡动画复位。
- 底部缩放徽标使用 DSH 主题变量（`--dsw-alias-bg-layer-1`、`--dsw-alias-border-l2`、`--dsw-alias-label-secondary` 等），无需硬编码颜色。
- 插件停止时移除所有监听、徽标与样式表，恢复被增强的图片样式。

## 安装

把本目录作为本地插件安装到当前 DSH profile（插件管理器或 `plugin_manager` 的 `install_bundle`），刷新页面后点击图片即可测试。

## 限制

- 官方后续若改动 ImageLightbox 的 DOM 结构，检测逻辑可能需要同步更新。
- 只增强官方 `ImageLightbox` 图片预览；页面内未点击放大的缩略图不会缩放。
- 仅支持鼠标/触控板；不包含键盘快捷键缩放或旋转功能。
