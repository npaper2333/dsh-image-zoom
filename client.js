window.__ModuleLoader__.load({
  id: '@local/dsh-image-zoom',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'imageZoom'
    const STYLE_ID = 'dsh-image-zoom-style'
    const MIN_SCALE = 1
    const MAX_SCALE = 8
    const DICT = {
      zh: {
        hint: '滚轮缩放 · 拖动平移 · 双击重置',
        openDefault: '用系统默认方法打开',
        openStarted: '已用系统默认应用打开',
        openFailed: '无法用系统默认方法打开图片',
      },
      en: {
        hint: 'Wheel to zoom · Drag to pan · Double-click to reset',
        openDefault: 'Open with system default app',
        openStarted: 'Opened with the system default app',
        openFailed: 'Could not open the image with the system default app',
      },
    }
    const CSS = `
.dsh-image-wheel-zoom-badge{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:1001;display:inline-flex;align-items:center;justify-content:center;min-width:44px;height:26px;padding:0 10px;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);border-radius:999px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);box-shadow:var(--dsw-elevation-panel,0 4px 16px rgba(0,0,0,.16));font:inherit;font-size:11px;line-height:1;font-variant-numeric:tabular-nums;pointer-events:none;user-select:none;}
`

    function clamp(value, min, max) {
      return Math.max(min, Math.min(max, value))
    }

    function OpenDefaultIcon() {
      return h('svg', {
        width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
      },
        h('path', { d: 'M14 4h6v6' }),
        h('path', { d: 'M20 4l-9 9' }),
        h('path', { d: 'M18 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h6' }),
      )
    }

    function apply(ctx) {
      if (typeof window === 'undefined' || typeof document === 'undefined') return
      const t = ctx.locale.bind(NS)

      ctx.effect(() => ctx.locale.register(NS, 'zh', DICT.zh), 'image-zoom: zh dictionary')
      ctx.effect(() => ctx.locale.register(NS, 'en', DICT.en), 'image-zoom: en dictionary')

      const notifyOpened = () => {
        try {
          if (ctx.contextMenus && typeof ctx.contextMenus.notify === 'function') {
            ctx.contextMenus.notify(t('openStarted'), true)
          }
        } catch { /* ignore */ }
      }

      const resolveMediaType = (target, blobType) => {
        const explicit = String(target.mediaType || blobType || '').split(';')[0].trim().toLowerCase()
        if (explicit.startsWith('image/')) return explicit
        const candidate = String(target.name || target.url || '').split(/[?#]/)[0]
        const match = /\.([a-z0-9]+)$/i.exec(candidate)
        const byExtension = {
          png: 'image/png', apng: 'image/apng', jpg: 'image/jpeg', jpeg: 'image/jpeg',
          webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml',
          avif: 'image/avif', tif: 'image/tiff', tiff: 'image/tiff', ico: 'image/x-icon',
          heic: 'image/heic', heif: 'image/heif',
        }
        return match ? byExtension[match[1].toLowerCase()] || '' : ''
      }

      const openWithDefaultApp = async (target) => {
        const sourcePath = target && typeof target.path === 'string' ? target.path : ''
        if (sourcePath) {
          try {
            const result = await ctx.remote.desktopFiles.open({ path: sourcePath })
            if (result && result.ok === true) {
              notifyOpened()
              return
            }
          } catch { /* fall back to opening a temporary copy from the displayed source */ }
        }
        const url = target && typeof target.url === 'string' ? target.url : ''
        if (!url) throw new Error('image source unavailable')
        const response = await fetch(url)
        if (!response.ok) throw new Error('image fetch failed: HTTP ' + response.status)
        const blob = await response.blob()
        const mediaType = resolveMediaType(target, blob.type)
        if (!mediaType) throw new Error('unsupported image media type')
        const fallbackName = (() => {
          try { return decodeURIComponent(url.split(/[?#]/)[0].split('/').pop() || 'image') } catch { return 'image' }
        })()
        const name = typeof target.name === 'string' && target.name.trim() ? target.name.trim() : fallbackName
        const result = await fetch('/image-zoom/open', {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: {
            'Content-Type': mediaType,
            'X-Image-Name': encodeURIComponent(name),
          },
          body: blob,
        })
        if (!result.ok) throw new Error('open request failed: HTTP ' + result.status)
        notifyOpened()
      }

      ctx.effect(() => ctx.contextMenus.register({
        id: 'image-zoom.openDefault',
        target: 'image',
        order: 150,
        resolve: (target) => {
          const available = Boolean(target && (
            (typeof target.path === 'string' && target.path.length > 0)
            || (typeof target.url === 'string' && target.url.length > 0)
          ))
          return [{
            id: 'openDefault',
            icon: { key: 'image-zoom.openDefault' },
            label: t('openDefault'),
            disabled: !available,
            failureLabel: t('openFailed'),
            run: () => openWithDefaultApp(target),
          }]
        },
      }), 'image-zoom: open image in system default application menu')

      ctx.slots.inject('contextMenu.icon', () => ctx.slots.register({
        name: 'contextMenu.icon',
        key: 'image-zoom.openDefault',
      }, OpenDefaultIcon))

      ctx.effect(() => {
        if (typeof MutationObserver === 'undefined') return undefined

        let activeImage = null
        let badge = null
        let scale = 1
        let tx = 0
        let ty = 0
        let drag = null
        let resetTimer = null
        const savedStyles = new WeakMap()

        function isLightboxImage(img) {
          if (!img || !(img instanceof HTMLImageElement)) return false
          const stage = img.parentElement
          if (!stage || stage.tagName !== 'DIV') return false
          const dialog = stage.parentElement
          if (!dialog || dialog.tagName !== 'DIV') return false
          if (dialog.getAttribute('role') !== 'dialog' || dialog.getAttribute('aria-modal') !== 'true') return false
          if (dialog.firstElementChild !== stage) return false
          let hasMask = false
          let hasButton = false
          for (const child of stage.children) {
            if (child === img) continue
            if (child.tagName === 'BUTTON') hasButton = true
            else if (child.tagName === 'DIV' && child.getAttribute('aria-hidden') === 'true') hasMask = true
          }
          return hasMask && hasButton
        }

        function findOpenLightboxImage() {
          const dialogs = document.querySelectorAll('div[role="dialog"][aria-modal="true"]')
          for (const dialog of dialogs) {
            if (!(dialog instanceof HTMLElement) || !dialog.isConnected) continue
            if (dialog.getClientRects().length === 0) continue
            const stage = dialog.firstElementChild
            if (!stage || stage.tagName !== 'DIV') continue
            for (const child of stage.children) {
              if (child.tagName === 'IMG' && isLightboxImage(child)) return child
            }
          }
          return null
        }

        function lightboxImageFrom(target) {
          if (!(target instanceof Element)) return null
          const img = target.tagName === 'IMG' ? target : target.closest('img')
          return isLightboxImage(img) ? img : null
        }

        function removeBadge() {
          if (!badge) return
          badge.remove()
          badge = null
        }

        function updateBadge() {
          if (!badge) return
          const text = Math.round(scale * 100) + '%'
          if (badge.textContent !== text) badge.textContent = text
          const hint = t('hint')
          if (badge.title !== hint) badge.title = hint
        }

        function ensureBadge() {
          if (!badge || !badge.isConnected) {
            badge = document.createElement('div')
            badge.className = 'dsh-image-wheel-zoom-badge'
            badge.setAttribute('aria-hidden', 'true')
            document.body.appendChild(badge)
          }
          updateBadge()
        }

        function applyTransform(img, animate) {
          if (!img) return
          img.style.transformOrigin = '50% 50%'
          img.style.transition = animate ? 'transform 160ms ease-out' : 'none'
          if (scale <= 1.0001) {
            scale = 1
            tx = 0
            ty = 0
            img.style.transform = ''
            img.style.cursor = 'zoom-in'
            return
          }
          img.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${scale})`
          img.style.cursor = drag ? 'grabbing' : 'grab'
        }

        function deactivateImage() {
          if (!activeImage) return
          const saved = savedStyles.get(activeImage)
          if (saved) {
            activeImage.style.cssText = saved.cssText
            activeImage.draggable = saved.draggable
            savedStyles.delete(activeImage)
          } else {
            activeImage.style.transform = ''
            activeImage.style.transformOrigin = ''
            activeImage.style.transition = ''
            activeImage.style.cursor = ''
            activeImage.style.willChange = ''
          }
          activeImage = null
        }

        function resetState() {
          if (resetTimer !== null) {
            window.clearTimeout(resetTimer)
            resetTimer = null
          }
          scale = 1
          tx = 0
          ty = 0
          drag = null
        }

        function syncFromDom() {
          const img = findOpenLightboxImage()
          if (img === activeImage) {
            if (img && !badge) ensureBadge()
            return
          }
          deactivateImage()
          resetState()
          removeBadge()
          activeImage = img
          if (!activeImage) return
          if (!savedStyles.has(activeImage)) {
            savedStyles.set(activeImage, {
              cssText: activeImage.style.cssText,
              draggable: activeImage.draggable,
            })
          }
          activeImage.draggable = false
          activeImage.style.transformOrigin = '50% 50%'
          activeImage.style.willChange = 'transform'
          activeImage.style.cursor = 'zoom-in'
          ensureBadge()
        }

        function viewMetricsFor(img) {
          const stage = img.parentElement
          const rect = stage.getBoundingClientRect()
          const style = window.getComputedStyle(stage)
          const padLeft = parseFloat(style.paddingLeft) || 0
          const padRight = parseFloat(style.paddingRight) || 0
          const padTop = parseFloat(style.paddingTop) || 0
          const padBottom = parseFloat(style.paddingBottom) || 0
          const left = rect.left + padLeft
          const top = rect.top + padTop
          const width = Math.max(1, rect.width - padLeft - padRight)
          const height = Math.max(1, rect.height - padTop - padBottom)
          return {
            left,
            top,
            width,
            height,
            centerX: left + width / 2,
            centerY: top + height / 2,
            imgWidth: img.offsetWidth || width,
            imgHeight: img.offsetHeight || height,
          }
        }

        function clampAxis(translation, baseCenter, scaledSize, viewStart, viewSize) {
          let minCenter
          let maxCenter
          if (scaledSize >= viewSize) {
            // The enlarged image always covers the viewport on this axis, and
            // either edge can be brought all the way to the opposite edge.
            minCenter = viewStart + viewSize - scaledSize / 2
            maxCenter = viewStart + scaledSize / 2
          } else {
            // Smaller than the viewport: keep the whole image inside it.
            minCenter = viewStart + scaledSize / 2
            maxCenter = viewStart + viewSize - scaledSize / 2
          }
          return clamp(translation, minCenter - baseCenter, maxCenter - baseCenter)
        }

        function clampPanFor(img, x, y, atScale) {
          const metrics = viewMetricsFor(img)
          return {
            x: clampAxis(x, metrics.centerX, metrics.imgWidth * atScale, metrics.left, metrics.width),
            y: clampAxis(y, metrics.centerY, metrics.imgHeight * atScale, metrics.top, metrics.height),
          }
        }

        function stopDrag() {
          if (!drag) return
          const pointerId = drag.pointerId
          const img = activeImage
          drag = null
          if (img) {
            try { img.releasePointerCapture(pointerId) } catch { /* ignore */ }
          }
        }

        function finishDrag() {
          if (!drag) return
          stopDrag()
          if (activeImage && activeImage.isConnected) applyTransform(activeImage, false)
        }

        function resetAnimated(img) {
          if (!img) return
          stopDrag()
          if (resetTimer !== null) {
            window.clearTimeout(resetTimer)
            resetTimer = null
          }
          const wasZoomed = scale > 1.0001
          scale = 1
          tx = 0
          ty = 0
          if (wasZoomed) {
            img.style.transformOrigin = '50% 50%'
            img.style.transition = 'transform 160ms ease-out'
            img.style.transform = 'translate3d(0px, 0px, 0) scale(1)'
            img.style.cursor = 'zoom-in'
            updateBadge()
            resetTimer = window.setTimeout(() => {
              resetTimer = null
              if (activeImage === img && scale === 1) {
                img.style.transform = ''
                img.style.transition = 'none'
              }
            }, 180)
          } else {
            applyTransform(img, false)
            updateBadge()
          }
        }

        function onWheel(event) {
          const img = lightboxImageFrom(event.target)
          if (!img) return
          if (img !== activeImage) syncFromDom()
          if (activeImage !== img) return
          event.preventDefault()
          event.stopPropagation()
          if (drag) {
            stopDrag()
            applyTransform(img, false)
          }
          if (event.deltaY === 0) return
          if (resetTimer !== null) {
            window.clearTimeout(resetTimer)
            resetTimer = null
          }
          let delta = event.deltaY
          if (event.deltaMode === 1) delta *= 16
          else if (event.deltaMode === 2) delta *= 400
          const factor = Math.exp(-delta * 0.0015)
          const next = clamp(scale * factor, MIN_SCALE, MAX_SCALE)
          const previous = scale
          if (Math.abs(next - previous) < 0.0001) {
            applyTransform(img, false)
            updateBadge()
            return
          }
          if (next <= 1.0001) {
            scale = 1
            tx = 0
            ty = 0
          } else {
            const metrics = viewMetricsFor(img)
            const centerX = metrics.centerX + tx
            const centerY = metrics.centerY + ty
            // Keep the image point under the cursor fixed while scaling.
            const imageX = (event.clientX - centerX) / previous
            const imageY = (event.clientY - centerY) / previous
            const newCenterX = event.clientX - imageX * next
            const newCenterY = event.clientY - imageY * next
            const pan = clampPanFor(img, newCenterX - metrics.centerX, newCenterY - metrics.centerY, next)
            scale = next
            tx = pan.x
            ty = pan.y
          }
          applyTransform(img, false)
          updateBadge()
        }

        function onPointerDown(event) {
          if (event.button !== 0) return
          if (event.isPrimary === false) return
          const img = lightboxImageFrom(event.target)
          if (!img) return
          if (img !== activeImage) syncFromDom()
          if (activeImage !== img || scale <= 1.0001) return
          event.preventDefault()
          event.stopPropagation()
          if (resetTimer !== null) {
            window.clearTimeout(resetTimer)
            resetTimer = null
          }
          if (drag && drag.pointerId !== event.pointerId) stopDrag()
          drag = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            startTx: tx,
            startTy: ty,
          }
          try { img.setPointerCapture(event.pointerId) } catch { /* ignore */ }
          applyTransform(img, false)
        }

        function onPointerMove(event) {
          if (!drag || event.pointerId !== drag.pointerId) return
          if (!activeImage || !activeImage.isConnected) {
            finishDrag()
            return
          }
          if (event.pointerType === 'mouse' && (event.buttons & 1) === 0) {
            finishDrag()
            return
          }
          event.preventDefault()
          const pan = clampPanFor(
            activeImage,
            drag.startTx + event.clientX - drag.startX,
            drag.startTy + event.clientY - drag.startY,
            scale,
          )
          tx = pan.x
          ty = pan.y
          applyTransform(activeImage, false)
        }

        function onPointerUp(event) {
          if (!drag || event.pointerId !== drag.pointerId) return
          finishDrag()
        }

        function onLostPointerCapture(event) {
          if (!drag || event.pointerId !== drag.pointerId) return
          if (event.target !== activeImage) return
          finishDrag()
        }

        function onWindowBlur() {
          finishDrag()
        }

        function onVisibilityChange() {
          if (document.visibilityState === 'hidden') finishDrag()
        }

        function onDoubleClick(event) {
          const img = lightboxImageFrom(event.target)
          if (!img) return
          if (img !== activeImage) syncFromDom()
          if (activeImage !== img) return
          event.preventDefault()
          event.stopPropagation()
          resetAnimated(img)
        }

        function onDragStart(event) {
          if (lightboxImageFrom(event.target)) event.preventDefault()
        }

        const previousStyle = document.getElementById(STYLE_ID)
        if (previousStyle) previousStyle.remove()
        const style = document.createElement('style')
        style.id = STYLE_ID
        style.textContent = CSS
        document.head.appendChild(style)

        const observer = new MutationObserver(syncFromDom)
        observer.observe(document.documentElement, { childList: true, subtree: true })
        document.addEventListener('wheel', onWheel, { capture: true, passive: false })
        document.addEventListener('pointerdown', onPointerDown, true)
        window.addEventListener('pointermove', onPointerMove, { capture: true, passive: false })
        window.addEventListener('pointerup', onPointerUp, true)
        window.addEventListener('pointercancel', onPointerUp, true)
        document.addEventListener('lostpointercapture', onLostPointerCapture, true)
        window.addEventListener('blur', onWindowBlur)
        document.addEventListener('visibilitychange', onVisibilityChange)
        document.addEventListener('dblclick', onDoubleClick, true)
        document.addEventListener('dragstart', onDragStart, true)
        syncFromDom()

        return () => {
          observer.disconnect()
          document.removeEventListener('wheel', onWheel, true)
          document.removeEventListener('pointerdown', onPointerDown, true)
          window.removeEventListener('pointermove', onPointerMove, true)
          window.removeEventListener('pointerup', onPointerUp, true)
          window.removeEventListener('pointercancel', onPointerUp, true)
          document.removeEventListener('lostpointercapture', onLostPointerCapture, true)
          window.removeEventListener('blur', onWindowBlur)
          document.removeEventListener('visibilitychange', onVisibilityChange)
          document.removeEventListener('dblclick', onDoubleClick, true)
          document.removeEventListener('dragstart', onDragStart, true)
          stopDrag()
          if (resetTimer !== null) {
            window.clearTimeout(resetTimer)
            resetTimer = null
          }
          deactivateImage()
          removeBadge()
          style.remove()
        }
      }, 'image-zoom: lightbox wheel zoom enhancement')
    }

    return {
      inject: ['locale', 'slots', 'contextMenus', 'remote', 'remote.desktopFiles'],
      apply,
    }
  },
})
