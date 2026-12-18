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
  - 指针居中缩放计算：图片未变换时左上 `baseLeft = stageLeft + (stageWidth - img.offsetWidth)/2`（纵向同理，stage padding 对称）；旧坐标相对图像 `u = (clientX - baseLeft - tx)/scale`；新 `tx = clientX - baseLeft - u * newScale`；再限制中心不超过预览区域边缘（留 32px）。
  - 缩放时清空 transition 并设置 `transform-origin:0 0`、`transform:translate3d(tx,ty,0) scale(s)`；回到 1 倍时清空 transform、平移归零。
  - 缩放 100% 时滚轮向下不缩小（防止图片变小离开视口），仍阻止背景滚动。
- **拖动**：放大后左键 pointerdown 命中预览图 → 记录起点与起始 tx/ty，`setPointerCapture`，pointermove 计算新平移并做范围约束，pointerup/pointercancel 结束；光标放大后 `grab`，拖动中 `grabbing`，100% 时 `zoom-in`。图片 `draggable=false`，阻止拖拽幽灵。
- **双击**：放大状态下双击图片 → 160ms 过渡动画回到 scale=1、tx=ty=0，结束后清除内联 transform/transition。
- **徽标**：`.dsh-image-wheel-zoom-badge` 由插件创建，`position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:1001`（高于 lightbox 的 1000），显示 `Math.round(scale*100)%`，`title` 为本地化提示「滚轮缩放 · 拖动平移 · 双击重置」/「Wheel to zoom · Drag to pan · Double-click to reset」；关闭预览随即移除。
- **清理**：`ctx.effect` 返回 disposer，移除全部捕获监听、MutationObserver、徽标和 `<style id="dsh-image-zoom-style">`，恢复当前图片的内联样式。

## 文件

- `client.js`：纯客户端增强逻辑，`window.__ModuleLoader__.load` 注册 `@local/dsh-image-zoom`，`inject:['locale']`，注册 `imageZoom` 中英文字典。
- `index.js`：Host 空 apply；`cordis.patch.yml` 插入 `image-zoom` 行。
- `locale/*.json`：插件详情页元数据。
