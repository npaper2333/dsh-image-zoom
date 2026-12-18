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
