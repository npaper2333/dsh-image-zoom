# 图片滚轮缩放

## 目标

为 DSH 官方 `ImageLightbox`（`@deepseek-ai/dsh-client-ui-primitives`）增加鼠标滚轮缩放能力，覆盖聊天用户图片、附件预览、Markdown 图片等所有复用该组件的图片预览。

## 官方结构（DSH 0.3.0-rc.4 核实）

```html
<div role="dialog" aria-modal="true" class="...backdrop">
  <div class="...stage">
    <div aria-hidden="true" class="...mask" onMouseDown=close></div>
    <img class="...image" src alt />
    <button class="...close" aria-label=close>...</button>
  </div>
</div>
```

`.image` 为 `position:relative; max-width:min(100%,1600px); max-height:100%; object-fit:contain`，stage 是 flex 居中并带 40px padding；官方只监听 Escape/Tab 和 mask 的 mousedown。

## 检测

- `isLightboxImage(img)`：`img.parentElement` 为 `stage`，`stage.parentElement` 是 `div[role="dialog"][aria-modal="true"]`，stage 内同时存在直接子元素 `button` 和 `[aria-hidden="true"]` 的遮罩 `div`。
- `findOpenLightbox()` 遍历打开且可见的 dialog，按同一结构找首个图片。
- `MutationObserver` 观察 `document.documentElement` 的 childList/subtree，检测预览打开/关闭/替换图片；状态变化时重置缩放为 1、平移为 0，并管理底部百分比徽标。

## 交互

- **wheel**：在 document 捕获阶段、`passive:false` 监听；命中预览图片时 `preventDefault()` + `stopPropagation()`。`deltaMode` 行/页换算成像素；`factor = exp(-pixels * 0.0015)`；新缩放 clamp [1,8]。
  - 采用 **光标位置固定** 缩放：`transform-origin:50% 50%`，`transform:translate3d(tx,ty,0) scale(s)`；图片屏幕中心 `C = (视口中心 + tx, 视口中心 + ty)`。旧倍率 `s1`、光标下相对图片中心的坐标 `u = (clientX - Cx)/s1`；新倍率 `s2` 下令新中心 `C' = (clientX - u*s2, clientY - v*s2)`，于是 `tx' = C'x - 视口中心x`、`ty'` 同理，保证光标下图像点位置不变。回到 1 倍时 `tx=ty=0`、清空 transform。
  - 视口 = stage 内容盒（`getBoundingClientRect` 去掉 padding，当前 padding 为 40px）；基准图片尺寸用 `img.offsetWidth/offsetHeight`（未变换布局尺寸）。
- **动态平移范围（解决高倍率拖不动）**：`clampAxis(translation, baseCenter, scaledSize, viewStart, viewSize)`：
  - 当 `scaledSize >= viewSize`（图片沿该轴覆盖视口）：屏幕中心范围 `[viewStart + viewSize - scaledSize/2, viewStart + scaledSize/2]`，即图片左/右（或上/下）边缘可拖到视口对侧边界，整个放大后的图片都能拖到视野内。
  - 当 `scaledSize < viewSize`：中心范围 `[viewStart + scaledSize/2, viewStart + viewSize - scaledSize/2]`，整张图保持在视口内。
  - 滚轮缩放和拖动平移共用 `clampPanFor(img, tx, ty, scale)`，所以高倍率下平移行程随 `scale` 增大而增大，不再固定为 ±(预览区域一半-32px)。
  - 缩放 100% 时滚轮向下不缩小（防止图片变小离开视口），仍阻止背景滚动。
- **拖动**：放大后左键 pointerdown（`isPrimary !== false`）命中预览图 → 记录起点与起始 tx/ty，对预览图调用 `setPointerCapture`（鼠标拖出窗口边缘仍可继续收到事件）；pointermove 由 window 捕获阶段监听，计算 `tx = startTx + (clientX - startX)`、`ty = startTy + (clientY - startY)`，再用当前倍率的 `clampPanFor` 做动态范围约束（上下对称，允许向上/向下拖动到图片边缘）；`finishDrag`/`stopDrag` 统一收尾并释放捕获。除 pointerup/pointercancel 外，监听 `lostpointercapture`、window `blur`、document `visibilitychange`（hidden）以及 pointermove 时 `pointerType==='mouse' && (buttons & 1)===0` 作为兜底，避免捕获丢失或拖出窗口后卡在 dragging 状态；开始滚轮缩放时也会先 `stopDrag` 并刷新 `grab` 光标。光标放大后 `grab`，拖动中 `grabbing`，100% 时 `zoom-in`。图片 `draggable=false`，阻止拖拽幽灵。
- **双击**：放大状态下双击图片 → 160ms 过渡动画回到 scale=1、tx=ty=0，结束后清除内联 transform/transition。
- **徽标**：`.dsh-image-wheel-zoom-badge` 由插件创建，`position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:1001`（高于 lightbox 的 1000），显示 `Math.round(scale*100)%`，`title` 为本地化提示「滚轮缩放 · 拖动平移 · 双击重置」/「Wheel to zoom · Drag to pan · Double-click to reset」；关闭预览随即移除。
- **清理**：`ctx.effect` 返回 disposer，移除全部捕获监听、MutationObserver、徽标和 `<style id="dsh-image-zoom-style">`，恢复当前图片的内联样式。

## 文件

- `client.js`：纯客户端增强逻辑，`window.__ModuleLoader__.load` 注册 `@local/dsh-image-zoom`，`inject:['locale']`，注册 `imageZoom` 中英文字典。
- `index.js`：Host 空 apply；`cordis.patch.yml` 插入 `image-zoom` 行。
- `locale/*.json`：插件详情页元数据。

## 右键菜单：用系统默认方法打开（2026-12-19 新增）

- 官方现状：`ui-file-actions` 为 image 目标注册「复制图片 / 下载 / 另存为…」，`ui-open-in-app` 为 image 目标只注册「在文件夹显示」；默认应用打开只存在于普通 file 目标。因此本插件注册自己的 image 菜单贡献补上此选项。
- 客户端：`inject: ['locale', 'slots', 'contextMenus', 'remote', 'remote.desktopFiles']`。`ctx.contextMenus.register({ id: 'image-zoom.openDefault', target: 'image', order: 150, resolve })`，返回动作 `{ id:'openDefault', icon:{key:'image-zoom.openDefault'}, label:t('openDefault'), disabled:!available, failureLabel:t('openFailed'), run:()=>openWithDefaultApp(target) }`；order 150 位于 file-actions(image, order100) 之后、open-in-app(image, order200) 之前。`contextMenu.icon` slot 注册 `image-zoom.openDefault` 的 14px 外开箭头图标。
- `openWithDefaultApp(target)`：
  1. 若 `target.path` 非空，先尝试 `ctx.remote.desktopFiles.open({ path: target.path })`（官方会做 Host 路径验证并用系统默认应用打开）；成功即提示并返回。
  2. 否则或失败后，要求 `target.url` 非空，`fetch(target.url)` 取 Blob；MIME 优先取 `target.mediaType`，其次 `blob.type`，再次按 `target.name`/URL 扩展名映射常见图片类型；都不明确则报不支持。
  3. POST 同源 `/image-zoom/open`，headers：`Content-Type: <image mime>`、`X-Image-Name: encodeURIComponent(name)`，body 为图片 Blob；`credentials:'same-origin'`。成功/失败用 `ctx.contextMenus.notify` / `failureLabel` 反馈。
- Host：`index.js` 改为 ESM 并用 Node 内建模块（child_process/fs/promises/os/path/url/crypto），`inject=['webServer']`，注册 `{ kind:'exact', path:'/image-zoom/open', auth:'required', handler }`。
  - 非 POST → 405；Content-Type 非 `image/*` → 415；请求体空 → 400；超过 50MB → 413。
  - `extensionFor(mediaType, originalName)` 优先已知 MIME 映射（png/apng/jpg/webp/gif/bmp/svg/avif/tif/ico/heic/heif），否则仅接受名称中的已知图片扩展，再否则 `.img`。
  - `safeImageName(rawName, ext)` 去除控制字符，替换 `\\/:*?"<>|` 为 `_`，去首部点/尾部点空格，最长 80 字符，并确保以正确图片扩展名结尾。
  - 临时目录 `path.join(os.tmpdir(),'dsh-image-open', Date.now().toString(36)+'-'+randomUUID().slice(0,8))`，`mkdir(recursive)` 后以 `wx` 写文件；成功保留给系统应用读取，后续请求异步清理 24 小时前的目录；失败立即 `rm(recursive,force)`。
  - `openWithNativeApp(filePath)`：Windows `spawn('explorer.exe', [explorerTarget(filePath)], {stdio:'ignore', windowsHide:true})`，Explorer 退出码 1 视为已委派成功；macOS `open [path]`；Linux `xdg-open [path]`；spawn/退出异常拒绝。
  - `explorerTarget` 复制官方 `dsh-native-command/src/path-opener.ts` 的 file URL 处理：非 ASCII 的连续百分号转义解码回字符，`,`→`%2C`，`=`→`%3D`，避免 Explorer 把路径截断。
- 依赖清单：`package.json` 的 `dsh.client.inject` 追加 `@deepseek-ai/dsh-client-ui-context-menu`；Host 需要 `webServer` 服务（基础 profile 已有）；客户端需要 `remote.desktopFiles`、`contextMenus`、`slots`。
- 验证：`node --check` 通过；Host helper 测试 `extensionFor('image/png','x.png')='.png'`、`safeImageName('../../题图*?.png','.png')='_.._题图__.png'`、`apply` 注册 exact/auth required 的 `/image-zoom/open`；插件重载后未鉴权 POST 应返回 401。实际右键界面与系统应用启动需刷新后在桌面端手动验证。
