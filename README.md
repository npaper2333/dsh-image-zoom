# DSH 图片滚轮缩放

DeepSeek Harness（DSH）插件：给 DSH 的图片预览（ImageLightbox，点击聊天里的图片、附件图片或 Markdown 图片后打开的原始图片浮层）增加滚轮缩放能力。

## 功能

- **滚轮缩放**：鼠标放在预览中的图片上滚动滚轮，以**鼠标光标所在位置为中心**放大/缩小，缩放时光标下的图像点保持固定，范围 100%–800%。触控板双指滚动/捏合（产生 ctrl+wheel）同样支持。
- **拖动平移**：放大超过 100% 后，按住鼠标左键拖动图片可平移查看细节；平移范围按当前缩放后的图片尺寸动态计算，可以把图片任意边缘拖到预览区域边缘，不会在放大到较高倍数时被固定范围卡住。
- **双击复位**：双击图片一键回到 100% 居中状态。
- **缩放提示**：打开预览时底部显示当前百分比小胶囊（如 `125%`），悬停提示操作方式；恢复 100% 后保持显示，关闭预览自动移除。
- **右键用系统默认方法打开**：图片右键菜单新增「用系统默认方法打开」/「Open with system default app」，位于「另存为…」与「在文件夹显示」之间。工作区里带本地路径的图片直接调用 DSH 官方 `remote.desktopFiles.open`；聊天中只有 `blob:` 地址的图片（如工具返回的截图、附件缩略图）由客户端读取显示中的图片字节，提交给 Host 写入临时文件后再用系统默认应用打开。
- **不破坏原有行为**：Esc 关闭、点击空白遮罩关闭、右上角关闭按钮、右键菜单等官方行为保持不变；只在图片元素上拦截滚轮/拖动事件。
- **拖动防卡住**：拖动时对预览图使用标准 pointer capture，使鼠标移出窗口边缘后仍可连续平移，同时用窗口级 `pointermove` 监听更新；除 `pointerup` 外，还会在 `pointercancel`、捕获丢失、窗口失焦、页面隐藏或检测到鼠标键已松开（`buttons` 无左键）时结束拖动；滚轮缩放开始或预览关闭/卸载时也会主动结束拖动并恢复 `grab` 光标。

## 实现

插件由客户端图片增强与一个 Host 路由组成，不修改 DSH 内置文件：

- 通过 `MutationObserver` 发现官方 `ImageLightbox` 打开的对话框（`[role="dialog"][aria-modal="true"]` 内 `stage > img` + 遮罩 + 关闭按钮结构），记录当前预览图片。
- 在 document 捕获阶段监听非 passive `wheel`，只在指针位于该预览图片上时 `preventDefault` 并应用 `transform: translate3d(tx,ty,0) scale(s)`；变换原点为图片中心，缩放前后按「光标下图像点不动」计算新的平移量。
- 通过内联样式设置 `transform-origin:50% 50%`，拖动时使用 pointer capture 与窗口级 pointermove 平移；缩放状态为单张图 1–8 倍。双击时用 160ms 过渡动画复位。
- 底部缩放徽标使用 DSH 主题变量（`--dsw-alias-bg-layer-1`、`--dsw-alias-border-l2`、`--dsw-alias-label-secondary` 等），无需硬编码颜色。
- 插件停止时移除所有监听、徽标与样式表，恢复被增强的图片样式。
- **右键菜单**：客户端向 `contextMenus` 注册 `target: 'image'`、`order: 150` 的贡献 `image-zoom.openDefault`，动作 `openDefault`，并注册 `contextMenu.icon` 的 `image-zoom.openDefault` 图标。带 `path` 的图片先走 `ctx.remote.desktopFiles.open({ path })`；失败或无路径时 `fetch(target.url)` 取图片字节，按 `target.mediaType` / `blob.type` / 扩展名确定 MIME，再 POST 到同源带鉴权的 `/image-zoom/open`（`Content-Type: image/*`、`X-Image-Name` 为 encodeURIComponent 后的名称）。
- **Host 路由**：`index.js` inject `['webServer']`，注册 exact + `auth: 'required'` 的 `POST /image-zoom/open`；只接受 `image/*` 且不超过 50MB 的请求体，将字节写入 `%TEMP%/dsh-image-open/<id>/<安全文件名>`，按平台用 `explorer.exe`（Windows，file URL 按官方方式转义）、`open`（macOS）或 `xdg-open`（Linux）以系统默认应用打开；打开失败清理临时目录，成功后在后续请求中顺带清理 24 小时前的临时目录。成功后显示「已用系统默认应用打开」提示；失败时菜单显示本地化的失败提示。

## 安装

把本目录作为本地插件安装到当前 DSH profile（插件管理器或 `plugin_manager` 的 `install_bundle`），刷新页面后点击图片即可测试。

## 限制

- 官方后续若改动 ImageLightbox 的 DOM 结构，检测逻辑可能需要同步更新。
- 只增强官方 `ImageLightbox` 图片预览；页面内未点击放大的缩略图不会缩放。
- 仅支持鼠标/触控板；不包含键盘快捷键缩放或旋转功能。
- 右键打开功能以当前 DSH 图片上下文菜单目标（`image`）为准；远程 HTTP 图片若受跨域限制无法读取字节且没有本地路径时，打开可能失败并显示错误提示。
