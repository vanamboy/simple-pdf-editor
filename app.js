/* Simple PDF Editor - 100% Client-Side */

pdfjsLib.GlobalWorkerOptions.workerSrc =
  "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js";

const TOOL_DEFAULTS = {
  select: { color: "#1e293b", size: 18, label: "Size" },
  text: { color: "#0f172a", size: 18, label: "Font" },
  draw: { color: "#dc2626", size: 3, label: "Stroke" },
  highlight: { color: "#facc15", size: 22, label: "Width" },
  signature: { color: "#0f172a", size: 18, label: "Size" },
};

const state = {
  pdfBytes: null,
  pdfDoc: null,
  fileName: "document.pdf",
  zoom: 1.15,
  tool: "select",
  toolSettings: structuredClone(TOOL_DEFAULTS),
  pages: [], // { pageIndex, viewport, width, height, pdfCanvas, overlayCanvas, ctx }
  annotations: [],
  selectedId: null,
  history: [],
  historyIndex: -1,
  pendingImage: null, // { dataUrl, aspect, label }
  imageCache: new Map(), // dataUrl -> HTMLImageElement
  activeInteraction: null, // drag, resize, stroke
  pendingTextTarget: null, // { pageIndex, x, y, editId? }
};

// DOM References
const els = {
  pdfFileInput: document.getElementById("pdfFileInput"),
  imageFileInput: document.getElementById("imageFileInput"),
  downloadBtn: document.getElementById("downloadBtn"),
  undoBtn: document.getElementById("undoBtn"),
  redoBtn: document.getElementById("redoBtn"),
  zoomOutBtn: document.getElementById("zoomOutBtn"),
  zoomInBtn: document.getElementById("zoomInBtn"),
  zoomLabel: document.getElementById("zoomLabel"),
  pageInfo: document.getElementById("pageInfo"),
  colorInput: document.getElementById("colorInput"),
  sizeInput: document.getElementById("sizeInput"),
  sizeLabel: document.getElementById("sizeLabel"),
  sizeValue: document.getElementById("sizeValue"),
  selectionActions: document.getElementById("selectionActions"),
  deleteSelectedBtn: document.getElementById("deleteSelectedBtn"),
  emptyState: document.getElementById("emptyState"),
  dropzone: document.getElementById("dropzone"),
  workspace: document.getElementById("workspace"),
  pagesContainer: document.getElementById("pagesContainer"),
  blankPdfBtn: document.getElementById("blankPdfBtn"),
  openSignatureBtn: document.getElementById("openSignatureBtn"),
  insertImageBtn: document.getElementById("insertImageBtn"),
  signatureModal: document.getElementById("signatureModal"),
  closeSigModalBtn: document.getElementById("closeSigModalBtn"),
  cancelSigBtn: document.getElementById("cancelSigBtn"),
  useSigBtn: document.getElementById("useSigBtn"),
  clearSigBtn: document.getElementById("clearSigBtn"),
  sigCanvas: document.getElementById("sigCanvas"),
  sigColorInput: document.getElementById("sigColorInput"),
  sigTextInput: document.getElementById("sigTextInput"),
  sigTextPreview: document.getElementById("sigTextPreview"),
  sigDrawPanel: document.getElementById("sigDrawPanel"),
  sigTypePanel: document.getElementById("sigTypePanel"),
  floatingTextEditor: document.getElementById("floatingTextEditor"),
  floatingTextArea: document.getElementById("floatingTextArea"),
  cancelTextBtn: document.getElementById("cancelTextBtn"),
  confirmTextBtn: document.getElementById("confirmTextBtn"),
  toast: document.getElementById("toast"),
};

let toastTimer = null;

function showToast(message) {
  els.toast.textContent = message;
  els.toast.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.classList.add("hidden");
  }, 2600);
}

function generateId() {
  return Math.random().toString(36).slice(2, 10);
}

/* ---------------- History (Undo / Redo) ---------------- */

function cloneAnnotations(list) {
  return list.map((item) => ({
    ...item,
    points: item.points ? item.points.map((p) => ({ ...p })) : undefined,
  }));
}

function pushHistory() {
  const snapshot = cloneAnnotations(state.annotations);
  state.history = state.history.slice(0, state.historyIndex + 1);
  state.history.push(snapshot);
  state.historyIndex = state.history.length - 1;
  updateHistoryButtons();
}

function undo() {
  if (state.historyIndex <= 0) return;
  state.historyIndex -= 1;
  state.annotations = cloneAnnotations(state.history[state.historyIndex]);
  state.selectedId = null;
  updateSelectionUI();
  updateHistoryButtons();
  redrawAllOverlays();
}

function redo() {
  if (state.historyIndex >= state.history.length - 1) return;
  state.historyIndex += 1;
  state.annotations = cloneAnnotations(state.history[state.historyIndex]);
  state.selectedId = null;
  updateSelectionUI();
  updateHistoryButtons();
  redrawAllOverlays();
}

function updateHistoryButtons() {
  els.undoBtn.disabled = state.historyIndex <= 0;
  els.redoBtn.disabled = state.historyIndex >= state.history.length - 1;
}

/* ---------------- Tool State ---------------- */

function setTool(toolName) {
  state.tool = toolName;
  if (toolName !== "signature" && toolName !== "image") {
    state.pendingImage = null;
  }

  document.querySelectorAll(".tool-btn[data-tool]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tool === toolName);
  });

  const cfg = state.toolSettings[toolName] || state.toolSettings.select;
  els.colorInput.value = cfg.color;
  els.sizeInput.value = cfg.size;
  els.sizeLabel.textContent = cfg.label;
  els.sizeValue.textContent = cfg.size;

  updateOverlayCursors();
}

function updateOverlayCursors() {
  const cursorClass =
    state.tool === "text"
      ? "cursor-text"
      : state.tool === "draw" || state.tool === "highlight" || state.pendingImage
      ? "cursor-crosshair"
      : "cursor-default";

  state.pages.forEach((page) => {
    page.overlayCanvas.classList.remove(
      "cursor-text",
      "cursor-crosshair",
      "cursor-move",
      "cursor-default"
    );
    page.overlayCanvas.classList.add(cursorClass);
  });
}

function updateSelectionUI() {
  const selected = state.annotations.find((a) => a.id === state.selectedId);
  els.selectionActions.classList.toggle("hidden", !selected);
  if (selected && selected.color) {
    els.colorInput.value = selected.color;
  }
  if (selected && typeof selected.fontSize === "number") {
    els.sizeInput.value = selected.fontSize;
    els.sizeValue.textContent = selected.fontSize;
  }
}

/* ---------------- PDF Loading & Rendering ---------------- */

async function loadPdfFromBytes(bytes, fileName) {
  try {
    const cleanBytes = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const loadingTask = pdfjsLib.getDocument({
      data: cleanBytes.slice(),
      disableWorker: window.location.protocol === "file:",
    });
    const pdfDoc = await loadingTask.promise;

    state.pdfBytes = cleanBytes;
    state.pdfDoc = pdfDoc;
    state.fileName = fileName || "document.pdf";
    state.annotations = [];
    state.selectedId = null;
    state.history = [[]];
    state.historyIndex = 0;

    els.emptyState.classList.add("hidden");
    els.pagesContainer.classList.remove("hidden");
    els.downloadBtn.disabled = false;
    els.zoomInBtn.disabled = false;
    els.zoomOutBtn.disabled = false;
    els.pageInfo.textContent = `${pdfDoc.numPages} page${pdfDoc.numPages > 1 ? "s" : ""}`;
    updateHistoryButtons();
    updateSelectionUI();

    await renderAllPages();
    showToast(`Loaded "${state.fileName}"`);
  } catch (err) {
    console.error(err);
    showToast("Could not open PDF. Please check that the file is valid.");
  }
}

async function createBlankPdf() {
  const doc = await PDFLib.PDFDocument.create();
  doc.addPage([612, 792]); // US Letter
  const bytes = await doc.save();
  await loadPdfFromBytes(bytes, "blank-document.pdf");
}

async function renderAllPages() {
  if (!state.pdfDoc) return;
  els.pagesContainer.innerHTML = "";
  state.pages = [];
  els.zoomLabel.textContent = `${Math.round(state.zoom * 100)}%`;

  const dpr = window.devicePixelRatio || 1;

  for (let i = 1; i <= state.pdfDoc.numPages; i++) {
    const page = await state.pdfDoc.getPage(i);
    const viewport = page.getViewport({ scale: state.zoom });

    const wrapper = document.createElement("div");
    wrapper.className = "page-wrapper";
    wrapper.style.width = `${viewport.width}px`;
    wrapper.style.height = `${viewport.height}px`;

    const badge = document.createElement("span");
    badge.className = "page-badge";
    badge.textContent = `Page ${i} / ${state.pdfDoc.numPages}`;

    const pdfCanvas = document.createElement("canvas");
    pdfCanvas.className = "pdf-canvas";
    pdfCanvas.width = Math.floor(viewport.width * dpr);
    pdfCanvas.height = Math.floor(viewport.height * dpr);
    pdfCanvas.style.width = `${viewport.width}px`;
    pdfCanvas.style.height = `${viewport.height}px`;

    const overlayCanvas = document.createElement("canvas");
    overlayCanvas.className = "overlay-canvas";
    overlayCanvas.width = Math.floor(viewport.width * dpr);
    overlayCanvas.height = Math.floor(viewport.height * dpr);
    overlayCanvas.style.width = `${viewport.width}px`;
    overlayCanvas.style.height = `${viewport.height}px`;

    wrapper.appendChild(pdfCanvas);
    wrapper.appendChild(overlayCanvas);
    wrapper.appendChild(badge);
    els.pagesContainer.appendChild(wrapper);

    const pdfCtx = pdfCanvas.getContext("2d");
    pdfCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    await page.render({ canvasContext: pdfCtx, viewport }).promise;

    const overlayCtx = overlayCanvas.getContext("2d");
    const pageModel = {
      pageIndex: i - 1,
      viewport,
      width: viewport.width,
      height: viewport.height,
      pdfCanvas,
      overlayCanvas,
      ctx: overlayCtx,
      dpr,
    };

    attachPageEvents(pageModel);
    state.pages.push(pageModel);
  }

  updateOverlayCursors();
  redrawAllOverlays();
}

/* ---------------- Overlay Drawing & Hit Testing ---------------- */

function getCachedImage(dataUrl) {
  if (state.imageCache.has(dataUrl)) {
    return state.imageCache.get(dataUrl);
  }
  const img = new Image();
  img.onload = () => redrawAllOverlays();
  img.src = dataUrl;
  state.imageCache.set(dataUrl, img);
  return img;
}

function getTextMetricsBox(ctx, item, pageWidth, pageHeight) {
  const fontPx = item.fontSize * state.zoom;
  ctx.save();
  ctx.font = `${fontPx}px Helvetica, Arial, sans-serif`;
  const lines = (item.text || "").split("\n");
  const lineHeight = fontPx * 1.25;
  let maxWidth = 20;
  for (const line of lines) {
    maxWidth = Math.max(maxWidth, ctx.measureText(line).width);
  }
  ctx.restore();
  return {
    x: item.x * pageWidth,
    y: item.y * pageHeight,
    w: maxWidth,
    h: Math.max(lineHeight, lines.length * lineHeight),
  };
}

function getAnnotationBounds(item, pageModel) {
  const { width, height, ctx } = pageModel;
  if (item.type === "text") {
    return getTextMetricsBox(ctx, item, width, height);
  }
  if (item.type === "image") {
    return {
      x: item.x * width,
      y: item.y * height,
      w: item.w * width,
      h: item.h * height,
    };
  }
  if (item.type === "stroke" && item.points.length > 0) {
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    for (const pt of item.points) {
      const px = pt.x * width;
      const py = pt.y * height;
      minX = Math.min(minX, px);
      minY = Math.min(minY, py);
      maxX = Math.max(maxX, px);
      maxY = Math.max(maxY, py);
    }
    const pad = Math.max(8, (item.size * state.zoom) / 2);
    return {
      x: minX - pad,
      y: minY - pad,
      w: Math.max(16, maxX - minX + pad * 2),
      h: Math.max(16, maxY - minY + pad * 2),
    };
  }
  return { x: 0, y: 0, w: 0, h: 0 };
}

function redrawPageOverlay(pageModel) {
  const { ctx, width, height, dpr, pageIndex } = pageModel;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const items = state.annotations.filter((a) => a.pageIndex === pageIndex);
  for (const item of items) {
    if (item.type === "stroke") {
      if (item.points.length < 1) continue;
      ctx.save();
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = item.color;
      ctx.lineWidth = item.size * state.zoom;
      ctx.globalAlpha = item.mode === "highlight" ? 0.35 : 1;
      ctx.beginPath();
      const first = item.points[0];
      ctx.moveTo(first.x * width, first.y * height);
      if (item.points.length === 1) {
        ctx.lineTo(first.x * width + 0.1, first.y * height + 0.1);
      } else {
        for (let i = 1; i < item.points.length; i++) {
          ctx.lineTo(item.points[i].x * width, item.points[i].y * height);
        }
      }
      ctx.stroke();
      ctx.restore();
    } else if (item.type === "text") {
      const fontPx = item.fontSize * state.zoom;
      const lineHeight = fontPx * 1.25;
      ctx.save();
      ctx.fillStyle = item.color;
      ctx.font = `${fontPx}px Helvetica, Arial, sans-serif`;
      ctx.textBaseline = "top";
      const lines = (item.text || "").split("\n");
      lines.forEach((line, idx) => {
        ctx.fillText(line, item.x * width, item.y * height + idx * lineHeight);
      });
      ctx.restore();
    } else if (item.type === "image") {
      const img = getCachedImage(item.dataUrl);
      if (img.complete) {
        ctx.drawImage(
          img,
          item.x * width,
          item.y * height,
          item.w * width,
          item.h * height
        );
      }
    }

    if (item.id === state.selectedId) {
      const b = getAnnotationBounds(item, pageModel);
      ctx.save();
      ctx.strokeStyle = "#2563eb";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 4]);
      ctx.strokeRect(b.x - 4, b.y - 4, b.w + 8, b.h + 8);
      if (item.type === "image") {
        ctx.setLineDash([]);
        ctx.fillStyle = "#2563eb";
        ctx.fillRect(b.x + b.w - 3, b.y + b.h - 3, 10, 10);
      }
      ctx.restore();
    }
  }
}

function redrawAllOverlays() {
  state.pages.forEach(redrawPageOverlay);
}

function hitTest(pageModel, px, py) {
  const items = state.annotations
    .filter((a) => a.pageIndex === pageModel.pageIndex)
    .slice()
    .reverse();

  for (const item of items) {
    const b = getAnnotationBounds(item, pageModel);
    if (item.type === "image" && item.id === state.selectedId) {
      const hx = b.x + b.w;
      const hy = b.y + b.h;
      if (Math.abs(px - hx) <= 10 && Math.abs(py - hy) <= 10) {
        return { item, handle: "resize" };
      }
    }
    if (
      px >= b.x - 6 &&
      px <= b.x + b.w + 6 &&
      py >= b.y - 6 &&
      py <= b.y + b.h + 6
    ) {
      return { item, handle: "move" };
    }
  }
  return null;
}

/* ---------------- Page Pointer Interactions ---------------- */

function getCanvasCoords(event, pageModel) {
  const rect = pageModel.overlayCanvas.getBoundingClientRect();
  const px = event.clientX - rect.left;
  const py = event.clientY - rect.top;
  return {
    px,
    py,
    nx: Math.min(1, Math.max(0, px / pageModel.width)),
    ny: Math.min(1, Math.max(0, py / pageModel.height)),
  };
}

function attachPageEvents(pageModel) {
  const canvas = pageModel.overlayCanvas;

  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    hideFloatingTextEditor();
    const { px, py, nx, ny } = getCanvasCoords(e, pageModel);

    // Pending Signature or Image placement
    if (state.pendingImage) {
      const defaultW = state.pendingImage.isSignature ? 0.24 : 0.28;
      const pageAspect = pageModel.width / pageModel.height;
      const normH = (defaultW * pageAspect) / state.pendingImage.aspect;

      const newItem = {
        id: generateId(),
        type: "image",
        pageIndex: pageModel.pageIndex,
        x: Math.max(0.02, Math.min(0.98 - defaultW, nx - defaultW / 2)),
        y: Math.max(0.02, Math.min(0.98 - normH, ny - normH / 2)),
        w: defaultW,
        h: normH,
        dataUrl: state.pendingImage.dataUrl,
      };
      state.annotations.push(newItem);
      state.selectedId = newItem.id;
      state.pendingImage = null;
      pushHistory();
      setTool("select");
      updateSelectionUI();
      redrawPageOverlay(pageModel);
      return;
    }

    if (state.tool === "text") {
      openFloatingTextEditor(e.clientX, e.clientY, {
        pageIndex: pageModel.pageIndex,
        x: nx,
        y: ny,
      });
      return;
    }

    if (state.tool === "draw" || state.tool === "highlight") {
      canvas.setPointerCapture(e.pointerId);
      const cfg = state.toolSettings[state.tool];
      const strokeItem = {
        id: generateId(),
        type: "stroke",
        mode: state.tool,
        pageIndex: pageModel.pageIndex,
        color: cfg.color,
        size: cfg.size,
        points: [{ x: nx, y: ny }],
      };
      state.annotations.push(strokeItem);
      state.selectedId = null;
      updateSelectionUI();
      state.activeInteraction = {
        kind: "stroke",
        item: strokeItem,
        pageModel,
      };
      redrawPageOverlay(pageModel);
      return;
    }

    if (state.tool === "select") {
      const hit = hitTest(pageModel, px, py);
      if (!hit) {
        state.selectedId = null;
        updateSelectionUI();
        redrawAllOverlays();
        return;
      }

      canvas.setPointerCapture(e.pointerId);
      state.selectedId = hit.item.id;
      updateSelectionUI();
      redrawAllOverlays();

      state.activeInteraction = {
        kind: hit.handle,
        item: hit.item,
        pageModel,
        startNx: nx,
        startNy: ny,
        origX: hit.item.x,
        origY: hit.item.y,
        origW: hit.item.w,
        origH: hit.item.h,
        origPoints: hit.item.points
          ? hit.item.points.map((p) => ({ ...p }))
          : null,
        moved: false,
      };
    }
  });

  canvas.addEventListener("pointermove", (e) => {
    const act = state.activeInteraction;
    if (!act || act.pageModel !== pageModel) return;
    const { nx, ny } = getCanvasCoords(e, pageModel);

    if (act.kind === "stroke") {
      const pts = act.item.points;
      const last = pts[pts.length - 1];
      if (Math.hypot(nx - last.x, ny - last.y) > 0.002) {
        pts.push({ x: nx, y: ny });
        redrawPageOverlay(pageModel);
      }
      return;
    }

    const dx = nx - act.startNx;
    const dy = ny - act.startNy;
    if (Math.abs(dx) > 0.001 || Math.abs(dy) > 0.001) {
      act.moved = true;
    }

    if (act.kind === "move") {
      if (act.item.type === "stroke") {
        act.item.points = act.origPoints.map((p) => ({
          x: p.x + dx,
          y: p.y + dy,
        }));
      } else {
        act.item.x = Math.max(0, Math.min(0.98, act.origX + dx));
        act.item.y = Math.max(0, Math.min(0.98, act.origY + dy));
      }
      redrawPageOverlay(pageModel);
    } else if (act.kind === "resize" && act.item.type === "image") {
      const aspectRatio = act.origW / act.origH;
      const newW = Math.max(0.04, Math.min(0.95 - act.origX, act.origW + dx));
      const newH = newW / aspectRatio;
      act.item.w = newW;
      act.item.h = newH;
      redrawPageOverlay(pageModel);
    }
  });

  canvas.addEventListener("pointerup", () => {
    const act = state.activeInteraction;
    if (!act || act.pageModel !== pageModel) return;
    if (act.kind === "stroke" || act.moved) {
      pushHistory();
    }
    state.activeInteraction = null;
  });

  canvas.addEventListener("dblclick", (e) => {
    const { px, py } = getCanvasCoords(e, pageModel);
    const hit = hitTest(pageModel, px, py);
    if (hit && hit.item.type === "text") {
      openFloatingTextEditor(e.clientX, e.clientY, {
        pageIndex: pageModel.pageIndex,
        x: hit.item.x,
        y: hit.item.y,
        editId: hit.item.id,
        initialText: hit.item.text,
      });
    }
  });
}

/* ---------------- Floating Text Editor ---------------- */

function openFloatingTextEditor(clientX, clientY, target) {
  state.pendingTextTarget = target;
  els.floatingTextArea.value = target.initialText || "";
  const left = Math.min(window.innerWidth - 256, Math.max(12, clientX));
  const top = Math.min(window.innerHeight - 130, Math.max(12, clientY));
  els.floatingTextEditor.style.left = `${left}px`;
  els.floatingTextEditor.style.top = `${top}px`;
  els.floatingTextEditor.classList.remove("hidden");
  setTimeout(() => els.floatingTextArea.focus(), 0);
}

function hideFloatingTextEditor() {
  els.floatingTextEditor.classList.add("hidden");
  state.pendingTextTarget = null;
}

function commitFloatingText() {
  if (!state.pendingTextTarget) return;
  const value = els.floatingTextArea.value.trim();
  const target = state.pendingTextTarget;
  hideFloatingTextEditor();

  if (!value) {
    if (target.editId) {
      state.annotations = state.annotations.filter((a) => a.id !== target.editId);
      state.selectedId = null;
      pushHistory();
      updateSelectionUI();
      redrawAllOverlays();
    }
    return;
  }

  if (target.editId) {
    const existing = state.annotations.find((a) => a.id === target.editId);
    if (existing) {
      existing.text = value;
      state.selectedId = existing.id;
    }
  } else {
    const cfg = state.toolSettings.text;
    const item = {
      id: generateId(),
      type: "text",
      pageIndex: target.pageIndex,
      x: target.x,
      y: target.y,
      text: value,
      color: cfg.color,
      fontSize: cfg.size,
    };
    state.annotations.push(item);
    state.selectedId = item.id;
  }

  pushHistory();
  updateSelectionUI();
  redrawAllOverlays();
}

/* ---------------- Signature Modal ---------------- */

let sigDrawing = false;
let sigHasStrokes = false;
let activeSigTab = "draw";

function initSignaturePad() {
  const ctx = els.sigCanvas.getContext("2d");
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = 2.8;

  const getPos = (e) => {
    const rect = els.sigCanvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * els.sigCanvas.width,
      y: ((e.clientY - rect.top) / rect.height) * els.sigCanvas.height,
    };
  };

  els.sigCanvas.addEventListener("pointerdown", (e) => {
    sigDrawing = true;
    sigHasStrokes = true;
    els.sigCanvas.setPointerCapture(e.pointerId);
    const p = getPos(e);
    ctx.strokeStyle = els.sigColorInput.value;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
  });

  els.sigCanvas.addEventListener("pointermove", (e) => {
    if (!sigDrawing) return;
    const p = getPos(e);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  });

  els.sigCanvas.addEventListener("pointerup", () => {
    sigDrawing = false;
  });
}

function clearSignaturePad() {
  const ctx = els.sigCanvas.getContext("2d");
  ctx.clearRect(0, 0, els.sigCanvas.width, els.sigCanvas.height);
  sigHasStrokes = false;
}

function trimCanvasToDataUrl(canvas) {
  const ctx = canvas.getContext("2d");
  const { width, height } = canvas;
  const imgData = ctx.getImageData(0, 0, width, height).data;

  let minX = width,
    minY = height,
    maxX = -1,
    maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const alpha = imgData[(y * width + x) * 4 + 3];
      if (alpha > 0) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;

  const pad = 8;
  const sx = Math.max(0, minX - pad);
  const sy = Math.max(0, minY - pad);
  const sw = Math.min(width - sx, maxX - minX + 1 + pad * 2);
  const sh = Math.min(height - sy, maxY - minY + 1 + pad * 2);

  const out = document.createElement("canvas");
  out.width = sw;
  out.height = sh;
  out.getContext("2d").drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
  return { dataUrl: out.toDataURL("image/png"), aspect: sw / sh };
}

function renderTypedSignatureDataUrl(text) {
  const clean = text.trim();
  if (!clean) return null;
  const c = document.createElement("canvas");
  c.width = 600;
  c.height = 160;
  const ctx = c.getContext("2d");
  ctx.font = 'italic 64px "Brush Script MT", "Segoe Script", Georgia, serif';
  ctx.fillStyle = els.sigColorInput.value;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(clean, c.width / 2, c.height / 2);
  return trimCanvasToDataUrl(c);
}

function openSignatureModal() {
  if (!state.pdfDoc) {
    showToast("Open a PDF first before placing a signature.");
    return;
  }
  els.signatureModal.classList.remove("hidden");
}

function closeSignatureModal() {
  els.signatureModal.classList.add("hidden");
}

/* ---------------- Export Edited PDF ---------------- */

function hexToRgb(hex) {
  const clean = hex.replace("#", "");
  const num = parseInt(clean, 16);
  return PDFLib.rgb(
    ((num >> 16) & 255) / 255,
    ((num >> 8) & 255) / 255,
    (num & 255) / 255
  );
}

async function dataUrlToPngBytes(dataUrl) {
  const res = await fetch(dataUrl);
  const buf = await res.arrayBuffer();
  return new Uint8Array(buf);
}

function toPdfPoint(pageModel, normX, normY) {
  const cx = normX * pageModel.viewport.width;
  const cy = normY * pageModel.viewport.height;
  return pageModel.viewport.convertToPdfPoint(cx, cy);
}

async function downloadEditedPdf() {
  if (!state.pdfBytes) return;
  els.downloadBtn.disabled = true;
  els.downloadBtn.textContent = "Exporting...";

  try {
    const pdfDoc = await PDFLib.PDFDocument.load(state.pdfBytes);
    const font = await pdfDoc.embedFont(PDFLib.StandardFonts.Helvetica);
    const pages = pdfDoc.getPages();
    const embeddedImages = new Map();

    for (const item of state.annotations) {
      const page = pages[item.pageIndex];
      const pageModel = state.pages[item.pageIndex];
      if (!page || !pageModel) continue;

      if (item.type === "stroke") {
        const color = hexToRgb(item.color);
        const opacity = item.mode === "highlight" ? 0.35 : 1;
        const pts = item.points;
        if (pts.length === 1) {
          const [px, py] = toPdfPoint(pageModel, pts[0].x, pts[0].y);
          page.drawCircle({
            x: px,
            y: py,
            size: item.size / 2,
            color,
            opacity,
          });
        } else {
          for (let i = 1; i < pts.length; i++) {
            const [x1, y1] = toPdfPoint(pageModel, pts[i - 1].x, pts[i - 1].y);
            const [x2, y2] = toPdfPoint(pageModel, pts[i].x, pts[i].y);
            page.drawLine({
              start: { x: x1, y: y1 },
              end: { x: x2, y: y2 },
              thickness: item.size,
              color,
              opacity,
              lineCap: PDFLib.LineCapStyle.Round,
            });
          }
        }
      } else if (item.type === "text") {
        const [px, py] = toPdfPoint(pageModel, item.x, item.y);
        const lineHeight = item.fontSize * 1.25;
        const lines = (item.text || "").split("\n");
        const color = hexToRgb(item.color);
        lines.forEach((line, idx) => {
          page.drawText(line, {
            x: px,
            y: py - item.fontSize * 0.85 - idx * lineHeight,
            size: item.fontSize,
            font,
            color,
          });
        });
      } else if (item.type === "image") {
        let embedded = embeddedImages.get(item.dataUrl);
        if (!embedded) {
          const isJpeg = item.dataUrl.startsWith("data:image/jpeg");
          const bytes = await dataUrlToPngBytes(item.dataUrl);
          embedded = isJpeg
            ? await pdfDoc.embedJpg(bytes)
            : await pdfDoc.embedPng(bytes);
          embeddedImages.set(item.dataUrl, embedded);
        }
        const [x1, y1] = toPdfPoint(pageModel, item.x, item.y);
        const [x2, y2] = toPdfPoint(
          pageModel,
          item.x + item.w,
          item.y + item.h
        );
        page.drawImage(embedded, {
          x: Math.min(x1, x2),
          y: Math.min(y1, y2),
          width: Math.abs(x2 - x1),
          height: Math.abs(y2 - y1),
        });
      }
    }

    const outBytes = await pdfDoc.save();
    const blob = new Blob([outBytes], { type: "application/pdf" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const baseName = state.fileName.replace(/\.pdf$/i, "");
    link.href = url;
    link.download = `${baseName}-edited.pdf`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showToast("Edited PDF downloaded!");
  } catch (err) {
    console.error(err);
    showToast("Failed to export PDF.");
  } finally {
    els.downloadBtn.disabled = false;
    els.downloadBtn.textContent = "Download PDF";
  }
}

/* ---------------- Event Listeners ---------------- */

function bindEvents() {
  // File open
  els.pdfFileInput.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const buf = await file.arrayBuffer();
    await loadPdfFromBytes(new Uint8Array(buf), file.name);
    e.target.value = "";
  });

  els.blankPdfBtn.addEventListener("click", createBlankPdf);
  els.downloadBtn.addEventListener("click", downloadEditedPdf);
  els.undoBtn.addEventListener("click", undo);
  els.redoBtn.addEventListener("click", redo);

  // Drag & drop PDF anywhere on workspace
  ["dragenter", "dragover"].forEach((evt) => {
    els.workspace.addEventListener(evt, (e) => {
      e.preventDefault();
      els.dropzone.classList.add("drag-over");
    });
  });

  ["dragleave", "drop"].forEach((evt) => {
    els.workspace.addEventListener(evt, (e) => {
      e.preventDefault();
      els.dropzone.classList.remove("drag-over");
    });
  });

  els.workspace.addEventListener("drop", async (e) => {
    const file = e.dataTransfer?.files?.[0];
    if (file && (file.type === "application/pdf" || file.name.endsWith(".pdf"))) {
      const buf = await file.arrayBuffer();
      await loadPdfFromBytes(new Uint8Array(buf), file.name);
    }
  });

  // Toolbar tools
  document.querySelectorAll(".tool-btn[data-tool]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tool = btn.dataset.tool;
      if (tool === "signature") {
        openSignatureModal();
      } else {
        setTool(tool);
      }
    });
  });

  // Color & Size controls
  els.colorInput.addEventListener("input", () => {
    const val = els.colorInput.value;
    if (state.toolSettings[state.tool]) {
      state.toolSettings[state.tool].color = val;
    }
    const selected = state.annotations.find((a) => a.id === state.selectedId);
    if (selected && (selected.type === "text" || selected.type === "stroke")) {
      selected.color = val;
      redrawAllOverlays();
    }
  });

  els.colorInput.addEventListener("change", () => {
    const selected = state.annotations.find((a) => a.id === state.selectedId);
    if (selected) pushHistory();
  });

  els.sizeInput.addEventListener("input", () => {
    const val = Number(els.sizeInput.value);
    els.sizeValue.textContent = val;
    if (state.toolSettings[state.tool]) {
      state.toolSettings[state.tool].size = val;
    }
    const selected = state.annotations.find((a) => a.id === state.selectedId);
    if (selected && selected.type === "text") {
      selected.fontSize = val;
      redrawAllOverlays();
    } else if (selected && selected.type === "stroke") {
      selected.size = val;
      redrawAllOverlays();
    }
  });

  els.sizeInput.addEventListener("change", () => {
    const selected = state.annotations.find((a) => a.id === state.selectedId);
    if (selected) pushHistory();
  });

  // Delete selected
  els.deleteSelectedBtn.addEventListener("click", () => {
    if (!state.selectedId) return;
    state.annotations = state.annotations.filter((a) => a.id !== state.selectedId);
    state.selectedId = null;
    pushHistory();
    updateSelectionUI();
    redrawAllOverlays();
  });

  // Zoom
  els.zoomOutBtn.addEventListener("click", async () => {
    state.zoom = Math.max(0.6, +(state.zoom - 0.15).toFixed(2));
    await renderAllPages();
  });

  els.zoomInBtn.addEventListener("click", async () => {
    state.zoom = Math.min(2.2, +(state.zoom + 0.15).toFixed(2));
    await renderAllPages();
  });

  // Image insertion
  els.insertImageBtn.addEventListener("click", () => {
    if (!state.pdfDoc) {
      showToast("Open a PDF first before inserting an image.");
      return;
    }
    els.imageFileInput.click();
  });

  els.imageFileInput.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        let dataUrl = reader.result;
        if (
          !dataUrl.startsWith("data:image/png") &&
          !dataUrl.startsWith("data:image/jpeg")
        ) {
          const canvas = document.createElement("canvas");
          canvas.width = img.width;
          canvas.height = img.height;
          canvas.getContext("2d").drawImage(img, 0, 0);
          dataUrl = canvas.toDataURL("image/png");
        }
        state.pendingImage = {
          dataUrl,
          aspect: img.width / img.height,
          isSignature: false,
        };
        updateOverlayCursors();
        showToast("Click anywhere on a PDF page to place the image.");
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  });

  // Floating text editor
  els.confirmTextBtn.addEventListener("click", commitFloatingText);
  els.cancelTextBtn.addEventListener("click", hideFloatingTextEditor);
  els.floatingTextArea.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      commitFloatingText();
    } else if (e.key === "Escape") {
      hideFloatingTextEditor();
    }
  });

  // Signature modal
  els.closeSigModalBtn.addEventListener("click", closeSignatureModal);
  els.cancelSigBtn.addEventListener("click", closeSignatureModal);
  els.clearSigBtn.addEventListener("click", clearSignaturePad);

  document.querySelectorAll(".sig-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      activeSigTab = tab.dataset.tab;
      document.querySelectorAll(".sig-tab").forEach((t) => {
        t.classList.toggle("active", t === tab);
      });
      els.sigDrawPanel.classList.toggle("hidden", activeSigTab !== "draw");
      els.sigTypePanel.classList.toggle("hidden", activeSigTab !== "type");
    });
  });

  els.sigColorInput.addEventListener("input", () => {
    els.sigTextPreview.style.color = els.sigColorInput.value;
  });

  els.sigTextInput.addEventListener("input", () => {
    els.sigTextPreview.textContent =
      els.sigTextInput.value.trim() || "Your Signature";
    els.sigTextPreview.style.color = els.sigColorInput.value;
  });

  els.useSigBtn.addEventListener("click", () => {
    let result = null;
    if (activeSigTab === "draw") {
      if (!sigHasStrokes) {
        showToast("Please draw your signature first.");
        return;
      }
      result = trimCanvasToDataUrl(els.sigCanvas);
    } else {
      result = renderTypedSignatureDataUrl(els.sigTextInput.value);
      if (!result) {
        showToast("Please type your signature first.");
        return;
      }
    }

    if (result) {
      state.pendingImage = {
        dataUrl: result.dataUrl,
        aspect: result.aspect,
        isSignature: true,
      };
      closeSignatureModal();
      updateOverlayCursors();
      showToast("Click anywhere on a PDF page to place your signature.");
    }
  });

  // Keyboard shortcuts
  window.addEventListener("keydown", (e) => {
    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
      e.preventDefault();
      redo();
      return;
    }
    if ((e.key === "Delete" || e.key === "Backspace") && state.selectedId) {
      e.preventDefault();
      els.deleteSelectedBtn.click();
      return;
    }

    const shortcutMap = {
      v: "select",
      t: "text",
      d: "draw",
      h: "highlight",
    };
    const key = e.key.toLowerCase();
    if (shortcutMap[key]) {
      setTool(shortcutMap[key]);
    } else if (key === "s" && !e.ctrlKey && !e.metaKey) {
      openSignatureModal();
    } else if (key === "i") {
      els.insertImageBtn.click();
    }
  });
}

initSignaturePad();
bindEvents();
setTool("select");
