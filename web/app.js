// MotionLite Studio Application Controller

(() => {
  const { evalCubicBezier, getPropValue, evaluateLayerProps, getWorldMatrix, renderScene } = window.MotionEngine;

  let project = createDefaultProject();
  let selectedLayerId = project.layers[0]?.id || null;
  let currentTime = 0;
  let isPlaying = false;
  let isLooping = true;
  let showGuides = true;
  let pxPerSec = 110;
  let mediaCache = {}; // mediaId -> HTMLImageElement | HTMLVideoElement | { dataUrl, type }

  // Viewport pan/zoom
  let viewScale = 1;
  let viewOffsetX = 0;
  let viewOffsetY = 0;

  // Undo/Redo
  const undoStack = [];
  const redoStack = [];

  // DOM refs
  const previewCanvas = document.getElementById("previewCanvas");
  const overlayCanvas = document.getElementById("overlayCanvas");
  const pCtx = previewCanvas.getContext("2d");
  const oCtx = overlayCanvas.getContext("2d");
  const rulerCanvas = document.getElementById("rulerCanvas");
  const rCtx = rulerCanvas.getContext("2d");

  const layerListEl = document.getElementById("layerList");
  const timelineLabelsEl = document.getElementById("timelineLabels");
  const timelineTracksEl = document.getElementById("timelineTracks");
  const timelineTracksWrap = document.getElementById("timelineTracksWrap");
  const playheadLine = document.getElementById("playheadLine");

  function uid() {
    return "l_" + Math.random().toString(36).slice(2, 9);
  }

  function createDefaultProject(opts = {}) {
    const width = opts.width || 1080;
    const height = opts.height || 1920;
    const fps = opts.fps || 24;
    const duration = opts.duration || 5;
    const bgColor = opts.bgColor || "#1a0509";
    const name = opts.name || "Untitled Motion";

    const nullId = uid();
    const shapeId = uid();
    const textId = uid();

    return {
      name,
      width,
      height,
      fps,
      duration,
      bgColor,
      media: {},
      layers: opts.empty
        ? []
        : [
            {
              id: textId,
              name: "Title Layer",
              type: "text",
              visible: true,
              parentId: nullId,
              start: 0,
              end: duration,
              x: 0,
              y: -30,
              scaleX: 1,
              scaleY: 1,
              rotation: 0,
              opacity: 100,
              anchorX: 0,
              anchorY: 0,
              blur: 0,
              brightness: 100,
              contrast: 100,
              saturate: 100,
              hue: 0,
              shadowBlur: 24,
              shadowColor: "#e11d48",
              blendMode: "source-over",
              text: "MOTION\nLITE",
              fontFamily: "Inter, Segoe UI, sans-serif",
              fontSize: 110,
              fontWeight: "800",
              textColor: "#ffffff",
              letterSpacing: 8,
              textAlign: "center",
              keyframes: {
                opacity: [
                  { time: 0, value: 0, bezier: [0.16, 1, 0.3, 1] },
                  { time: 0.7, value: 100, bezier: [0.42, 0, 0.58, 1] },
                ],
              },
            },
            {
              id: shapeId,
              name: "Crimson Frame",
              type: "shape",
              shapeType: "rect",
              visible: true,
              parentId: nullId,
              start: 0,
              end: duration,
              width: 560,
              height: 560,
              cornerRadius: 48,
              fill: "#2a0811",
              stroke: "#e11d48",
              strokeWidth: 8,
              x: 0,
              y: 0,
              scaleX: 1,
              scaleY: 1,
              rotation: 0,
              opacity: 100,
              anchorX: 0,
              anchorY: 0,
              blur: 0,
              brightness: 100,
              contrast: 100,
              saturate: 100,
              hue: 0,
              shadowBlur: 40,
              shadowColor: "#e11d48",
              blendMode: "source-over",
              keyframes: {
                rotation: [
                  { time: 0, value: -18, bezier: [0.34, 1.56, 0.64, 1] },
                  { time: 1.4, value: 0, bezier: [0.42, 0, 0.58, 1] },
                ],
              },
            },
            {
              id: nullId,
              name: "Master Rig (Null)",
              type: "null",
              visible: true,
              parentId: "",
              start: 0,
              end: duration,
              x: 0,
              y: 0,
              scaleX: 1,
              scaleY: 1,
              rotation: 0,
              opacity: 100,
              anchorX: 0,
              anchorY: 0,
              keyframes: {
                scaleX: [
                  { time: 0, value: 0.72, bezier: [0.16, 1, 0.3, 1] },
                  { time: 1.2, value: 1.0, bezier: [0.42, 0, 0.58, 1] },
                ],
                scaleY: [
                  { time: 0, value: 0.72, bezier: [0.16, 1, 0.3, 1] },
                  { time: 1.2, value: 1.0, bezier: [0.42, 0, 0.58, 1] },
                ],
              },
            },
          ],
    };
  }

  function pushUndo() {
    undoStack.push(JSON.stringify(project));
    if (undoStack.length > 40) undoStack.shift();
    redoStack.length = 0;
  }

  function undo() {
    if (!undoStack.length) return;
    redoStack.push(JSON.stringify(project));
    project = JSON.parse(undoStack.pop());
    restoreMediaFromProject();
    refreshAll();
  }

  function redo() {
    if (!redoStack.length) return;
    undoStack.push(JSON.stringify(project));
    project = JSON.parse(redoStack.pop());
    restoreMediaFromProject();
    refreshAll();
  }

  function getSelectedLayer() {
    return project.layers.find((l) => l.id === selectedLayerId) || null;
  }

  function formatTimecode(sec) {
    const fps = project.fps || 24;
    const clamped = Math.max(0, sec);
    const mins = Math.floor(clamped / 60);
    const secs = Math.floor(clamped % 60);
    const frames = Math.floor((clamped % 1) * fps + 1e-4);
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(mins)}:${pad(secs)}:${pad(frames)}`;
  }

  function fitViewport() {
    const box = document.getElementById("viewportContainer").getBoundingClientRect();
    previewCanvas.width = box.width;
    previewCanvas.height = box.height;
    overlayCanvas.width = box.width;
    overlayCanvas.height = box.height;
    const pad = 44;
    viewScale = Math.min((box.width - pad) / project.width, (box.height - pad) / project.height);
    viewOffsetX = box.width / 2;
    viewOffsetY = box.height / 2;
    renderFrame();
  }

  function renderFrame() {
    const cw = previewCanvas.width;
    const ch = previewCanvas.height;
    pCtx.clearRect(0, 0, cw, ch);

    // Render composition into offscreen or transformed canvas
    pCtx.save();
    pCtx.translate(viewOffsetX - (project.width * viewScale) / 2, viewOffsetY - (project.height * viewScale) / 2);
    pCtx.scale(viewScale, viewScale);

    // Clip to composition bounds
    pCtx.beginPath();
    pCtx.rect(0, 0, project.width, project.height);
    pCtx.clip();

    renderScene(pCtx, project, currentTime, mediaCache);
    pCtx.restore();

    renderOverlay();
  }

  function renderOverlay() {
    const cw = overlayCanvas.width;
    const ch = overlayCanvas.height;
    oCtx.clearRect(0, 0, cw, ch);

    const compLeft = viewOffsetX - (project.width * viewScale) / 2;
    const compTop = viewOffsetY - (project.height * viewScale) / 2;
    const compW = project.width * viewScale;
    const compH = project.height * viewScale;

    // Composition border
    oCtx.strokeStyle = "#2f2f3d";
    oCtx.lineWidth = 1;
    oCtx.strokeRect(compLeft, compTop, compW, compH);

    // Safe margin & center crosshairs
    if (showGuides) {
      oCtx.save();
      oCtx.strokeStyle = "rgba(255,255,255,0.12)";
      oCtx.setLineDash([4, 4]);
      const mx = compW * 0.08;
      const my = compH * 0.08;
      oCtx.strokeRect(compLeft + mx, compTop + my, compW - mx * 2, compH - my * 2);

      oCtx.beginPath();
      oCtx.moveTo(viewOffsetX, compTop);
      oCtx.lineTo(viewOffsetX, compTop + compH);
      oCtx.moveTo(compLeft, viewOffsetY);
      oCtx.lineTo(compLeft + compW, viewOffsetY);
      oCtx.stroke();
      oCtx.restore();
    }

    // Selected layer gizmo
    const layer = getSelectedLayer();
    if (!layer || currentTime < layer.start || currentTime > layer.end) return;

    const m = getWorldMatrix(layer, project, currentTime);
    const toScreen = (lx, ly) => {
      const pt = m.transformPoint(new DOMPoint(lx, ly));
      return {
        x: viewOffsetX + pt.x * viewScale,
        y: viewOffsetY + pt.y * viewScale,
      };
    };

    if (layer.type === "null" || layer.type === "camera") {
      const c = toScreen(0, 0);
      oCtx.save();
      oCtx.strokeStyle = layer.type === "null" ? "#38bdf8" : "#a855f7";
      oCtx.lineWidth = 2;
      oCtx.beginPath();
      oCtx.arc(c.x, c.y, 12, 0, Math.PI * 2);
      oCtx.moveTo(c.x - 18, c.y);
      oCtx.lineTo(c.x + 18, c.y);
      oCtx.moveTo(c.x, c.y - 18);
      oCtx.lineTo(c.x, c.y + 18);
      oCtx.stroke();
      oCtx.restore();
      return;
    }

    const box = getLayerBounds(layer);
    const tl = toScreen(-box.w / 2, -box.h / 2);
    const tr = toScreen(box.w / 2, -box.h / 2);
    const br = toScreen(box.w / 2, box.h / 2);
    const bl = toScreen(-box.w / 2, box.h / 2);
    const rotHandle = toScreen(0, -box.h / 2 - 36 / viewScale);
    const topMid = toScreen(0, -box.h / 2);

    oCtx.save();
    oCtx.strokeStyle = "#e11d48";
    oCtx.lineWidth = 1.5;
    oCtx.beginPath();
    oCtx.moveTo(tl.x, tl.y);
    oCtx.lineTo(tr.x, tr.y);
    oCtx.lineTo(br.x, br.y);
    oCtx.lineTo(bl.x, bl.y);
    oCtx.closePath();
    oCtx.stroke();

    // Rotation stem
    oCtx.beginPath();
    oCtx.moveTo(topMid.x, topMid.y);
    oCtx.lineTo(rotHandle.x, rotHandle.y);
    oCtx.stroke();

    [tl, tr, br, bl].forEach((pt) => {
      oCtx.fillStyle = "#ffffff";
      oCtx.fillRect(pt.x - 4, pt.y - 4, 8, 8);
      oCtx.strokeRect(pt.x - 4, pt.y - 4, 8, 8);
    });

    oCtx.fillStyle = "#fbbf24";
    oCtx.beginPath();
    oCtx.arc(rotHandle.x, rotHandle.y, 5, 0, Math.PI * 2);
    oCtx.fill();
    oCtx.stroke();
    oCtx.restore();
  }

  function getLayerBounds(layer) {
    if (layer.type === "shape") {
      return { w: layer.width || 240, h: layer.height || 240 };
    }
    if (layer.type === "text") {
      const size = layer.fontSize || 72;
      const lines = (layer.text || "").split("\n");
      const maxLen = Math.max(...lines.map((s) => s.length), 1);
      return { w: maxLen * size * 0.62, h: lines.length * size * 1.2 };
    }
    if (layer.type === "image" || layer.type === "video") {
      return { w: layer.width || 400, h: layer.height || 400 };
    }
    return { w: 120, h: 120 };
  }

  // TIMELINE & LAYER LIST RENDERING
  function refreshLayerList() {
    layerListEl.innerHTML = "";
    const colorMap = {
      shape: "#e11d48",
      text: "#f59e0b",
      image: "#10b981",
      video: "#3b82f6",
      null: "#38bdf8",
      camera: "#a855f7",
    };

    project.layers.forEach((layer) => {
      const row = document.createElement("div");
      row.className = "layer-item" + (layer.id === selectedLayerId ? " selected" : "");
      row.onclick = () => selectLayer(layer.id);

      const dot = document.createElement("span");
      dot.className = "layer-type-dot";
      dot.style.background = colorMap[layer.type] || "#888";

      const name = document.createElement("span");
      name.className = "layer-item-name";
      name.textContent = layer.name;

      const eye = document.createElement("button");
      eye.className = "layer-eye" + (layer.visible === false ? " off" : "");
      eye.textContent = "👁";
      eye.title = "Toggle Visibility";
      eye.onclick = (e) => {
        e.stopPropagation();
        pushUndo();
        layer.visible = layer.visible === false ? true : false;
        refreshAll();
      };

      row.append(dot, name, eye);
      layerListEl.appendChild(row);
    });
  }

  function refreshTimeline() {
    const totalW = Math.max(timelineTracksWrap.clientWidth, project.duration * pxPerSec + 80);
    timelineTracksEl.style.width = totalW + "px";

    // Ruler
    rulerCanvas.width = timelineTracksWrap.clientWidth;
    rulerCanvas.height = 26;
    const scrollX = timelineTracksWrap.scrollLeft;
    rCtx.clearRect(0, 0, rulerCanvas.width, 26);
    rCtx.fillStyle = "#121217";
    rCtx.fillRect(0, 0, rulerCanvas.width, 26);
    rCtx.strokeStyle = "#323242";
    rCtx.fillStyle = "#8b8b9e";
    rCtx.font = "10px Consolas, monospace";

    const step = pxPerSec < 70 ? 1 : 0.5;
    for (let t = 0; t <= project.duration + 0.01; t += step) {
      const x = t * pxPerSec - scrollX;
      if (x < -20 || x > rulerCanvas.width + 20) continue;
      const isMajor = Math.abs(t - Math.round(t)) < 0.01;
      rCtx.beginPath();
      rCtx.moveTo(x, isMajor ? 8 : 16);
      rCtx.lineTo(x, 26);
      rCtx.stroke();
      if (isMajor) {
        rCtx.fillText(`${Math.round(t)}s`, x + 3, 13);
      }
    }

    // Labels & Tracks
    timelineLabelsEl.innerHTML = "";
    timelineTracksEl.innerHTML = "";

    project.layers.forEach((layer) => {
      const lbl = document.createElement("div");
      lbl.className = "tl-label-row" + (layer.id === selectedLayerId ? " selected" : "");
      lbl.textContent = layer.name;
      lbl.onclick = () => selectLayer(layer.id);
      timelineLabelsEl.appendChild(lbl);

      const track = document.createElement("div");
      track.className = "tl-track-row";

      const bar = document.createElement("div");
      bar.className = "tl-bar" + (layer.id === selectedLayerId ? " selected" : "");
      bar.style.left = layer.start * pxPerSec + "px";
      bar.style.width = Math.max(16, (layer.end - layer.start) * pxPerSec) + "px";

      const hLeft = document.createElement("div");
      hLeft.className = "tl-handle left";
      const hRight = document.createElement("div");
      hRight.className = "tl-handle right";
      bar.append(hLeft, hRight);

      // Drag bar / trim
      bar.addEventListener("mousedown", (e) => {
        e.stopPropagation();
        selectLayer(layer.id);
        const startX = e.clientX;
        const origStart = layer.start;
        const origEnd = layer.end;
        const mode = e.target === hLeft ? "left" : e.target === hRight ? "right" : "move";
        pushUndo();

        const onMove = (me) => {
          const dt = (me.clientX - startX) / pxPerSec;
          if (mode === "move") {
            const dur = origEnd - origStart;
            layer.start = Math.max(0, Math.min(project.duration - dur, origStart + dt));
            layer.end = layer.start + dur;
          } else if (mode === "left") {
            layer.start = Math.max(0, Math.min(origEnd - 0.1, origStart + dt));
          } else {
            layer.end = Math.min(project.duration, Math.max(origStart + 0.1, origEnd + dt));
          }
          refreshTimeline();
          renderFrame();
        };
        const onUp = () => {
          window.removeEventListener("mousemove", onMove);
          window.removeEventListener("mouseup", onUp);
        };
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
      });

      // Keyframe diamonds
      const allKfTimes = new Set();
      Object.values(layer.keyframes || {}).forEach((arr) => {
        arr.forEach((kf) => allKfTimes.add(Number(kf.time.toFixed(3))));
      });
      allKfTimes.forEach((localT) => {
        const d = document.createElement("div");
        d.className = "tl-kf-diamond";
        d.style.left = localT * pxPerSec + "px";
        d.title = `Keyframe @ ${(layer.start + localT).toFixed(2)}s`;
        d.addEventListener("mousedown", (e) => {
          e.stopPropagation();
          selectLayer(layer.id);
          seekTo(layer.start + localT);
        });
        bar.appendChild(d);
      });

      track.appendChild(bar);
      timelineTracksEl.appendChild(track);
    });

    updatePlayheadUI();
  }

  function updatePlayheadUI() {
    playheadLine.style.left = currentTime * pxPerSec + "px";
    document.getElementById("timecodeDisplay").textContent = formatTimecode(currentTime);
    document.getElementById("durationDisplay").textContent = formatTimecode(project.duration);
  }

  function seekTo(sec) {
    currentTime = Math.max(0, Math.min(project.duration, sec));
    // Sync video elements
    project.layers.forEach((l) => {
      if (l.type === "video" && mediaCache[l.mediaId]) {
        const vid = mediaCache[l.mediaId];
        const localT = Math.max(0, currentTime - l.start);
        if (Math.abs(vid.currentTime - localT) > 0.04) {
          vid.currentTime = localT;
        }
      }
    });
    updatePlayheadUI();
    refreshInspectorValues();
    renderFrame();
  }

  // INSPECTOR
  function selectLayer(id) {
    selectedLayerId = id;
    refreshLayerList();
    refreshTimeline();
    refreshInspector();
    renderOverlay();
  }

  function refreshInspector() {
    const layer = getSelectedLayer();
    const empty = document.getElementById("inspectorEmpty");
    const content = document.getElementById("inspectorContent");
    if (!layer) {
      empty.classList.remove("hidden");
      content.classList.add("hidden");
      return;
    }
    empty.classList.add("hidden");
    content.classList.remove("hidden");

    document.getElementById("propName").value = layer.name || "";
    document.getElementById("propBlend").value = layer.blendMode || "source-over";

    // Parent dropdown (exclude self)
    const parentSel = document.getElementById("propParent");
    parentSel.innerHTML = `<option value="">None (World)</option>`;
    project.layers.forEach((other) => {
      if (other.id !== layer.id) {
        const opt = document.createElement("option");
        opt.value = other.id;
        opt.textContent = other.name;
        parentSel.appendChild(opt);
      }
    });
    parentSel.value = layer.parentId || "";

    // Sub-panes
    document.getElementById("shapeProps").classList.toggle("hidden", layer.type !== "shape");
    document.getElementById("textProps").classList.toggle("hidden", layer.type !== "text");
    document.getElementById("cameraProps").classList.toggle("hidden", layer.type !== "camera");

    if (layer.type === "shape") {
      document.getElementById("propShapeType").value = layer.shapeType || "rect";
      document.getElementById("propCornerRadius").value = layer.cornerRadius || 0;
      document.getElementById("propWidth").value = layer.width || 240;
      document.getElementById("propHeight").value = layer.height || 240;
      document.getElementById("propFill").value = layer.fill || "#e11d48";
      document.getElementById("propStroke").value = layer.stroke || "#ffffff";
      document.getElementById("propStrokeWidth").value = layer.strokeWidth || 0;
    } else if (layer.type === "text") {
      document.getElementById("propText").value = layer.text || "";
      document.getElementById("propFontFamily").value = layer.fontFamily || "Inter, Segoe UI, sans-serif";
      document.getElementById("propFontSize").value = layer.fontSize || 72;
      document.getElementById("propTextColor").value = layer.textColor || "#ffffff";
      document.getElementById("propFontWeight").value = layer.fontWeight || "600";
      document.getElementById("propLetterSpacing").value = layer.letterSpacing || 0;
      document.getElementById("propTextAlign").value = layer.textAlign || "center";
    } else if (layer.type === "camera") {
      document.getElementById("propCameraShake").value = layer.cameraShake || 0;
    }

    document.getElementById("propAnchorX").value = layer.anchorX || 0;
    document.getElementById("propAnchorY").value = layer.anchorY || 0;
    document.getElementById("propBrightness").value = layer.brightness ?? 100;
    document.getElementById("propContrast").value = layer.contrast ?? 100;
    document.getElementById("propSaturate").value = layer.saturate ?? 100;
    document.getElementById("propHue").value = layer.hue ?? 0;
    document.getElementById("propShadowBlur").value = layer.shadowBlur || 0;
    document.getElementById("propShadowColor").value = layer.shadowColor || "#e11d48";

    refreshInspectorValues();
    refreshGraphEditor();
  }

  function refreshInspectorValues() {
    const layer = getSelectedLayer();
    if (!layer) return;
    const p = evaluateLayerProps(layer, currentTime);
    const localT = currentTime - layer.start;

    document.getElementById("propX").value = Math.round(p.x * 10) / 10;
    document.getElementById("propY").value = Math.round(p.y * 10) / 10;
    document.getElementById("propScaleX").value = Math.round(p.scaleX * 100) / 100;
    document.getElementById("propScaleY").value = Math.round(p.scaleY * 100) / 100;
    document.getElementById("propRotation").value = Math.round(p.rotation * 10) / 10;
    document.getElementById("propOpacity").value = Math.round(p.opacity);
    document.getElementById("propBlur").value = Math.round(p.blur * 10) / 10;

    document.querySelectorAll(".kf-btn").forEach((btn) => {
      const prop = btn.dataset.kf;
      const kfs = (layer.keyframes && layer.keyframes[prop]) || [];
      btn.classList.toggle("has-kf", kfs.length > 0);
      const atKf = kfs.some((k) => Math.abs(k.time - localT) < 0.03);
      btn.classList.toggle("at-kf", atKf);
    });
  }

  function setAnimatableProp(prop, val) {
    const layer = getSelectedLayer();
    if (!layer) return;
    const localT = Math.max(0, currentTime - layer.start);
    const kfs = layer.keyframes && layer.keyframes[prop];
    if (kfs && kfs.length > 0) {
      const existing = kfs.find((k) => Math.abs(k.time - localT) < 0.03);
      if (existing) {
        existing.value = val;
      } else {
        kfs.push({ time: localT, value: val, bezier: [0.42, 0, 0.58, 1] });
        kfs.sort((a, b) => a.time - b.time);
      }
      refreshTimeline();
    } else {
      layer[prop] = val;
    }
    refreshInspectorValues();
    renderFrame();
  }

  function toggleKeyframe(prop) {
    const layer = getSelectedLayer();
    if (!layer) return;
    pushUndo();
    layer.keyframes = layer.keyframes || {};
    layer.keyframes[prop] = layer.keyframes[prop] || [];
    const kfs = layer.keyframes[prop];
    const localT = Math.max(0, currentTime - layer.start);
    const idx = kfs.findIndex((k) => Math.abs(k.time - localT) < 0.03);

    if (idx >= 0) {
      kfs.splice(idx, 1);
    } else {
      const curVal = evaluateLayerProps(layer, currentTime)[prop];
      kfs.push({ time: localT, value: curVal, bezier: [0.42, 0, 0.58, 1] });
      kfs.sort((a, b) => a.time - b.time);
    }
    refreshTimeline();
    refreshInspectorValues();
    refreshGraphEditor();
  }

  // BEZIER GRAPH SYNC
  function getActiveSegmentKf() {
    const layer = getSelectedLayer();
    const prop = document.getElementById("graphPropSelect").value;
    if (!layer || !layer.keyframes || !layer.keyframes[prop] || layer.keyframes[prop].length < 2) {
      return null;
    }
    const kfs = layer.keyframes[prop];
    const localT = currentTime - layer.start;
    for (let i = 0; i < kfs.length - 1; i++) {
      if (localT >= kfs[i].time - 0.01 && localT <= kfs[i + 1].time + 0.01) {
        return kfs[i];
      }
    }
    return kfs[0];
  }

  function refreshGraphEditor() {
    const kf = getActiveSegmentKf();
    const info = document.getElementById("graphTargetInfo");
    if (!kf) {
      info.textContent = "Tambahkan minimal 2 keyframe pada properti ini untuk mengedit kurva.";
      window.BezierGraphEditor.setBezier([0.42, 0, 0.58, 1]);
      return;
    }
    info.textContent = `Mengedit kurva dari keyframe @ ${kf.time.toFixed(2)}s`;
    const bz = kf.bezier || [0.42, 0, 0.58, 1];
    window.BezierGraphEditor.setBezier(bz);
    document.getElementById("bezierReadout").textContent =
      `cubic-bezier(${bz.map((n) => n.toFixed(2)).join(", ")})`;
  }

  // ADD LAYERS
  function addLayer(type, extra = {}) {
    pushUndo();
    const base = {
      id: uid(),
      name:
        type === "null"
          ? "Null Object"
          : type === "camera"
          ? "Camera Rig"
          : type === "text"
          ? "New Text"
          : type === "shape"
          ? "Shape"
          : extra.name || "Media",
      type,
      visible: true,
      parentId: "",
      start: 0,
      end: project.duration,
      x: 0,
      y: 0,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      opacity: 100,
      anchorX: 0,
      anchorY: 0,
      blur: 0,
      brightness: 100,
      contrast: 100,
      saturate: 100,
      hue: 0,
      shadowBlur: 0,
      shadowColor: "#e11d48",
      blendMode: "source-over",
      keyframes: {},
      ...extra,
    };

    if (type === "shape") {
      Object.assign(base, {
        shapeType: "rect",
        width: 280,
        height: 280,
        cornerRadius: 24,
        fill: "#e11d48",
        stroke: "#ffffff",
        strokeWidth: 0,
      });
    } else if (type === "text") {
      Object.assign(base, {
        text: "DOUBLE TAP",
        fontFamily: "Inter, Segoe UI, sans-serif",
        fontSize: 80,
        fontWeight: "700",
        textColor: "#ffffff",
        letterSpacing: 2,
        textAlign: "center",
      });
    } else if (type === "camera") {
      base.cameraShake = 0;
    }

    project.layers.unshift(base);
    selectLayer(base.id);
    renderFrame();
  }

  function restoreMediaFromProject() {
    mediaCache = {};
    Object.entries(project.media || {}).forEach(([id, item]) => {
      if (item.type === "image") {
        const img = new Image();
        img.onload = () => renderFrame();
        img.src = item.dataUrl;
        mediaCache[id] = img;
      } else if (item.type === "video") {
        const vid = document.createElement("video");
        vid.muted = true;
        vid.playsInline = true;
        vid.src = item.dataUrl;
        vid.onloadeddata = () => renderFrame();
        mediaCache[id] = vid;
      }
    });
  }

  // PLAYBACK LOOP
  let lastTick = 0;
  function tick(ts) {
    if (!isPlaying) return;
    if (!lastTick) lastTick = ts;
    const dt = (ts - lastTick) / 1000;
    lastTick = ts;

    // Quantize to project FPS if playing
    let next = currentTime + dt;
    if (next > project.duration) {
      if (isLooping) next = 0;
      else {
        next = project.duration;
        togglePlay(false);
      }
    }
    seekTo(next);
    if (isPlaying) requestAnimationFrame(tick);
  }

  function togglePlay(force) {
    isPlaying = force !== undefined ? force : !isPlaying;
    document.getElementById("btnPlayPause").textContent = isPlaying ? "⏸" : "▶";
    if (isPlaying) {
      lastTick = 0;
      requestAnimationFrame(tick);
    }
  }

  // VIEWPORT INTERACTION (SELECT, DRAG, SCALE, ROTATE)
  let vpDrag = null;
  overlayCanvas.addEventListener("mousedown", (e) => {
    const rect = overlayCanvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    if (e.button === 1 || e.shiftKey) {
      vpDrag = { mode: "pan", startX: sx, startY: sy, origOX: viewOffsetX, origOY: viewOffsetY };
      return;
    }

    const layer = getSelectedLayer();
    if (layer && currentTime >= layer.start && currentTime <= layer.end) {
      const m = getWorldMatrix(layer, project, currentTime);
      const toScreen = (lx, ly) => {
        const pt = m.transformPoint(new DOMPoint(lx, ly));
        return { x: viewOffsetX + pt.x * viewScale, y: viewOffsetY + pt.y * viewScale };
      };
      const box = getLayerBounds(layer);
      const rotPt = toScreen(0, -box.h / 2 - 36 / viewScale);
      if (Math.hypot(sx - rotPt.x, sy - rotPt.y) < 12) {
        pushUndo();
        const center = toScreen(0, 0);
        const startAngle = Math.atan2(sy - center.y, sx - center.x);
        vpDrag = {
          mode: "rotate",
          center,
          startAngle,
          origRot: evaluateLayerProps(layer, currentTime).rotation,
        };
        return;
      }

      const brPt = toScreen(box.w / 2, box.h / 2);
      if (Math.hypot(sx - brPt.x, sy - brPt.y) < 12) {
        pushUndo();
        const center = toScreen(0, 0);
        const startDist = Math.max(10, Math.hypot(sx - center.x, sy - center.y));
        const p = evaluateLayerProps(layer, currentTime);
        vpDrag = { mode: "scale", center, startDist, origSX: p.scaleX, origSY: p.scaleY };
        return;
      }
    }

    // Hit test layers top-to-bottom
    const compX = (sx - viewOffsetX) / viewScale;
    const compY = (sy - viewOffsetY) / viewScale;
    let hit = null;
    for (const l of project.layers) {
      if (l.visible === false || currentTime < l.start || currentTime > l.end) continue;
      if (l.type === "null" || l.type === "camera") continue;
      const inv = getWorldMatrix(l, project, currentTime).inverse();
      const local = inv.transformPoint(new DOMPoint(compX, compY));
      const b = getLayerBounds(l);
      if (Math.abs(local.x) <= b.w / 2 && Math.abs(local.y) <= b.h / 2) {
        hit = l;
        break;
      }
    }

    if (hit) {
      selectLayer(hit.id);
      pushUndo();
      const p = evaluateLayerProps(hit, currentTime);
      vpDrag = { mode: "move", startX: sx, startY: sy, origX: p.x, origY: p.y };
    } else if (layer) {
      pushUndo();
      const p = evaluateLayerProps(layer, currentTime);
      vpDrag = { mode: "move", startX: sx, startY: sy, origX: p.x, origY: p.y };
    }
  });

  window.addEventListener("mousemove", (e) => {
    if (!vpDrag) return;
    const rect = overlayCanvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const layer = getSelectedLayer();

    if (vpDrag.mode === "pan") {
      viewOffsetX = vpDrag.origOX + (sx - vpDrag.startX);
      viewOffsetY = vpDrag.origOY + (sy - vpDrag.startY);
      renderFrame();
    } else if (vpDrag.mode === "move" && layer) {
      const dx = (sx - vpDrag.startX) / viewScale;
      const dy = (sy - vpDrag.startY) / viewScale;
      setAnimatableProp("x", Math.round(vpDrag.origX + dx));
      setAnimatableProp("y", Math.round(vpDrag.origY + dy));
    } else if (vpDrag.mode === "rotate" && layer) {
      const ang = Math.atan2(sy - vpDrag.center.y, sx - vpDrag.center.x);
      const deg = ((ang - vpDrag.startAngle) * 180) / Math.PI;
      setAnimatableProp("rotation", Math.round((vpDrag.origRot + deg) * 10) / 10);
    } else if (vpDrag.mode === "scale" && layer) {
      const dist = Math.hypot(sx - vpDrag.center.x, sy - vpDrag.center.y);
      const factor = dist / vpDrag.startDist;
      setAnimatableProp("scaleX", Math.max(0.05, Number((vpDrag.origSX * factor).toFixed(2))));
      setAnimatableProp("scaleY", Math.max(0.05, Number((vpDrag.origSY * factor).toFixed(2))));
    }
  });

  window.addEventListener("mouseup", () => {
    vpDrag = null;
  });

  overlayCanvas.addEventListener("wheel", (e) => {
    if (e.ctrlKey) {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.1 : 0.9;
      viewScale = Math.max(0.1, Math.min(4, viewScale * factor));
      renderFrame();
    }
  });

  // TIMELINE SCRUBBING
  const rulerWrap = document.getElementById("timelineRulerWrap");
  let scrubbing = false;
  function scrubAt(clientX) {
    const rect = rulerWrap.getBoundingClientRect();
    const x = clientX - rect.left + timelineTracksWrap.scrollLeft;
    seekTo(x / pxPerSec);
  }
  rulerWrap.addEventListener("mousedown", (e) => {
    scrubbing = true;
    scrubAt(e.clientX);
  });
  window.addEventListener("mousemove", (e) => {
    if (scrubbing) scrubAt(e.clientX);
  });
  window.addEventListener("mouseup", () => {
    scrubbing = false;
  });

  // WIRE UI EVENTS
  function bindUI() {
    window.BezierGraphEditor.init(document.getElementById("bezierCanvas"), (bz) => {
      const kf = getActiveSegmentKf();
      if (kf) {
        kf.bezier = bz;
        document.getElementById("bezierReadout").textContent =
          `cubic-bezier(${bz.map((n) => n.toFixed(2)).join(", ")})`;
        renderFrame();
      }
    });

    document.querySelectorAll(".preset-btn").forEach((btn) => {
      btn.onclick = () => {
        const bz = btn.dataset.bezier.split(",").map(Number);
        const kf = getActiveSegmentKf();
        if (kf) {
          pushUndo();
          kf.bezier = bz;
          refreshGraphEditor();
          renderFrame();
        }
      };
    });

    document.getElementById("graphPropSelect").onchange = refreshGraphEditor;

    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
        document.querySelectorAll(".tab-pane").forEach((p) => p.classList.remove("active"));
        btn.classList.add("active");
        document.getElementById("tab-" + btn.dataset.tab).classList.add("active");
        if (btn.dataset.tab === "graph") refreshGraphEditor();
      };
    });

    document.querySelectorAll(".add-btn").forEach((btn) => {
      btn.onclick = () => {
        const type = btn.dataset.add;
        if (type === "image") document.getElementById("fileImageInput").click();
        else if (type === "video") document.getElementById("fileVideoInput").click();
        else addLayer(type);
      };
    });

    document.getElementById("fileImageInput").onchange = (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const mediaId = uid();
        project.media[mediaId] = { type: "image", dataUrl: reader.result, name: file.name };
        const img = new Image();
        img.onload = () => {
          mediaCache[mediaId] = img;
          const scaleFit = Math.min(800 / img.naturalWidth, 800 / img.naturalHeight, 1);
          addLayer("image", {
            name: file.name,
            mediaId,
            width: Math.round(img.naturalWidth * scaleFit),
            height: Math.round(img.naturalHeight * scaleFit),
          });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
      e.target.value = "";
    };

    document.getElementById("fileVideoInput").onchange = (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const mediaId = uid();
        project.media[mediaId] = { type: "video", dataUrl: reader.result, name: file.name };
        const vid = document.createElement("video");
        vid.muted = true;
        vid.playsInline = true;
        vid.onloadeddata = () => {
          mediaCache[mediaId] = vid;
          const scaleFit = Math.min(900 / vid.videoWidth, 900 / vid.videoHeight, 1);
          addLayer("video", {
            name: file.name,
            mediaId,
            width: Math.round(vid.videoWidth * scaleFit),
            height: Math.round(vid.videoHeight * scaleFit),
          });
        };
        vid.src = reader.result;
      };
      reader.readAsDataURL(file);
      e.target.value = "";
    };

    // Inspector inputs
    document.getElementById("propName").oninput = (e) => {
      const l = getSelectedLayer();
      if (l) {
        l.name = e.target.value;
        refreshLayerList();
        refreshTimeline();
      }
    };
    document.getElementById("propParent").onchange = (e) => {
      const l = getSelectedLayer();
      if (l) {
        pushUndo();
        l.parentId = e.target.value;
        renderFrame();
      }
    };
    document.getElementById("propBlend").onchange = (e) => {
      const l = getSelectedLayer();
      if (l) {
        pushUndo();
        l.blendMode = e.target.value;
        renderFrame();
      }
    };

    const animMap = {
      propX: "x",
      propY: "y",
      propScaleX: "scaleX",
      propScaleY: "scaleY",
      propRotation: "rotation",
      propOpacity: "opacity",
      propBlur: "blur",
    };
    Object.entries(animMap).forEach(([elId, prop]) => {
      document.getElementById(elId).onchange = (e) => {
        pushUndo();
        setAnimatableProp(prop, parseFloat(e.target.value) || 0);
      };
    });

    document.querySelectorAll(".kf-btn").forEach((btn) => {
      btn.onclick = () => toggleKeyframe(btn.dataset.kf);
    });

    const directProps = [
      ["propAnchorX", "anchorX", parseFloat],
      ["propAnchorY", "anchorY", parseFloat],
      ["propShapeType", "shapeType", String],
      ["propCornerRadius", "cornerRadius", parseFloat],
      ["propWidth", "width", parseFloat],
      ["propHeight", "height", parseFloat],
      ["propFill", "fill", String],
      ["propStroke", "stroke", String],
      ["propStrokeWidth", "strokeWidth", parseFloat],
      ["propText", "text", String],
      ["propFontFamily", "fontFamily", String],
      ["propFontSize", "fontSize", parseFloat],
      ["propTextColor", "textColor", String],
      ["propFontWeight", "fontWeight", String],
      ["propLetterSpacing", "letterSpacing", parseFloat],
      ["propTextAlign", "textAlign", String],
      ["propCameraShake", "cameraShake", parseFloat],
      ["propBrightness", "brightness", parseFloat],
      ["propContrast", "contrast", parseFloat],
      ["propSaturate", "saturate", parseFloat],
      ["propHue", "hue", parseFloat],
      ["propShadowBlur", "shadowBlur", parseFloat],
      ["propShadowColor", "shadowColor", String],
    ];
    directProps.forEach(([elId, prop, parser]) => {
      const el = document.getElementById(elId);
      el.oninput = () => {
        const l = getSelectedLayer();
        if (!l) return;
        l[prop] = parser(el.value);
        renderFrame();
      };
    });

    // Layer order / duplicate / delete / split
    document.getElementById("btnLayerUp").onclick = () => {
      const idx = project.layers.findIndex((l) => l.id === selectedLayerId);
      if (idx > 0) {
        pushUndo();
        [project.layers[idx - 1], project.layers[idx]] = [project.layers[idx], project.layers[idx - 1]];
        refreshAll();
      }
    };
    document.getElementById("btnLayerDown").onclick = () => {
      const idx = project.layers.findIndex((l) => l.id === selectedLayerId);
      if (idx >= 0 && idx < project.layers.length - 1) {
        pushUndo();
        [project.layers[idx + 1], project.layers[idx]] = [project.layers[idx], project.layers[idx + 1]];
        refreshAll();
      }
    };
    document.getElementById("btnLayerDup").onclick = duplicateSelected;
    document.getElementById("btnLayerDel").onclick = deleteSelected;
    document.getElementById("btnSplitLayer").onclick = splitSelected;

    // Transport
    document.getElementById("btnPlayPause").onclick = () => togglePlay();
    document.getElementById("btnStart").onclick = () => seekTo(0);
    document.getElementById("btnPrevFrame").onclick = () => seekTo(currentTime - 1 / project.fps);
    document.getElementById("btnNextFrame").onclick = () => seekTo(currentTime + 1 / project.fps);
    document.getElementById("btnLoop").onclick = (e) => {
      isLooping = !isLooping;
      e.target.classList.toggle("active", isLooping);
    };
    document.getElementById("timelineZoom").oninput = (e) => {
      pxPerSec = Number(e.target.value);
      refreshTimeline();
    };
    document.getElementById("btnToggleGuides").onclick = (e) => {
      showGuides = !showGuides;
      e.target.classList.toggle("active", showGuides);
      renderOverlay();
    };
    document.getElementById("btnZoomFit").onclick = fitViewport;
    document.getElementById("btnUndo").onclick = undo;
    document.getElementById("btnRedo").onclick = redo;
    document.getElementById("projectNameInput").oninput = (e) => {
      project.name = e.target.value;
    };

    // Modals: New Project
    document.getElementById("btnNewProject").onclick = () => {
      document.getElementById("newProjectModal").classList.remove("hidden");
    };
    document.getElementById("btnCancelNew").onclick = () => {
      document.getElementById("newProjectModal").classList.add("hidden");
    };
    document.getElementById("btnConfirmNew").onclick = () => {
      const [w, h] = document.getElementById("newProjPreset").value.split("x").map(Number);
      const fps = Number(document.getElementById("newProjFps").value);
      const dur = Math.max(1, Number(document.getElementById("newProjDur").value) || 5);
      const bg = document.getElementById("newProjBg").value;
      const name = document.getElementById("newProjName").value || "Untitled Motion";
      project = createDefaultProject({ width: w, height: h, fps, duration: dur, bgColor: bg, name });
      selectedLayerId = project.layers[0]?.id || null;
      currentTime = 0;
      document.getElementById("newProjectModal").classList.add("hidden");
      refreshAll();
      fitViewport();
    };

    // Save / Open
    document.getElementById("btnSaveProject").onclick = saveProject;
    document.getElementById("btnOpenProject").onclick = openProjectModal;
    document.getElementById("btnCloseOpen").onclick = () => {
      document.getElementById("openProjectModal").classList.add("hidden");
    };

    // Export
    document.getElementById("btnExport").onclick = () => {
      document.getElementById("exportProgressBox").classList.add("hidden");
      document.getElementById("exportDoneBox").classList.add("hidden");
      document.getElementById("btnStartExport").disabled = false;
      document.getElementById("exportModal").classList.remove("hidden");
    };
    document.getElementById("btnCancelExport").onclick = () => {
      document.getElementById("exportModal").classList.add("hidden");
    };
    document.getElementById("btnStartExport").onclick = runExport;
    document.getElementById("btnOpenExportsFolder").onclick = () => {
      fetch("/api/open-exports", { method: "POST" });
    };

    // Keyboard shortcuts
    window.addEventListener("keydown", (e) => {
      if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)) return;
      if (e.code === "Space") {
        e.preventDefault();
        togglePlay();
      } else if (e.ctrlKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        undo();
      } else if (e.ctrlKey && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
      } else if (e.ctrlKey && e.key.toLowerCase() === "d") {
        e.preventDefault();
        duplicateSelected();
      } else if (e.ctrlKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        saveProject();
      } else if (e.key === "Delete") {
        deleteSelected();
      } else if (e.key.toLowerCase() === "s") {
        splitSelected();
      } else if (e.key === ",") {
        seekTo(currentTime - 1 / project.fps);
      } else if (e.key === ".") {
        seekTo(currentTime + 1 / project.fps);
      }
    });

    window.addEventListener("resize", fitViewport);
    timelineTracksWrap.addEventListener("scroll", refreshTimeline);
    window.addEventListener("beforeunload", () => {
      navigator.sendBeacon("/api/shutdown");
    });
  }

  function duplicateSelected() {
    const l = getSelectedLayer();
    if (!l) return;
    pushUndo();
    const copy = JSON.parse(JSON.stringify(l));
    copy.id = uid();
    copy.name = l.name + " Copy";
    project.layers.unshift(copy);
    selectLayer(copy.id);
    renderFrame();
  }

  function deleteSelected() {
    if (!selectedLayerId) return;
    pushUndo();
    project.layers = project.layers.filter((l) => l.id !== selectedLayerId);
    selectedLayerId = project.layers[0]?.id || null;
    refreshAll();
  }

  function splitSelected() {
    const l = getSelectedLayer();
    if (!l || currentTime <= l.start + 0.05 || currentTime >= l.end - 0.05) return;
    pushUndo();
    const right = JSON.parse(JSON.stringify(l));
    right.id = uid();
    right.name = l.name + " (2)";
    right.start = currentTime;
    l.end = currentTime;
    project.layers.unshift(right);
    selectLayer(right.id);
    renderFrame();
  }

  async function saveProject() {
    const res = await fetch("/api/project/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: project.name, project }),
    });
    const data = await res.json();
    const btn = document.getElementById("btnSaveProject");
    btn.textContent = data.ok ? "Saved ✓" : "Error";
    setTimeout(() => (btn.textContent = "Save"), 1500);
  }

  async function openProjectModal() {
    const res = await fetch("/api/projects");
    const data = await res.json();
    const list = document.getElementById("openProjectList");
    list.innerHTML = "";
    if (!data.projects.length) {
      list.innerHTML = `<p class="hint">Belum ada project tersimpan di Documents/MotionLite Projects.</p>`;
    } else {
      data.projects.forEach((p) => {
        const row = document.createElement("div");
        row.className = "proj-row";
        row.innerHTML = `<span>${p.name}</span><span class="hint">${p.filename}</span>`;
        row.onclick = async () => {
          const r = await fetch(`/api/project?name=${encodeURIComponent(p.filename)}`);
          const d = await r.json();
          if (d.project) {
            project = d.project;
            selectedLayerId = project.layers[0]?.id || null;
            currentTime = 0;
            restoreMediaFromProject();
            refreshAll();
            fitViewport();
            document.getElementById("openProjectModal").classList.add("hidden");
          }
        };
        list.appendChild(row);
      });
    }
    document.getElementById("openProjectModal").classList.remove("hidden");
  }

  async function runExport() {
    togglePlay(false);
    const format = document.getElementById("exportFormat").value;
    const crf = Number(document.getElementById("exportCrf").value);
    const progBox = document.getElementById("exportProgressBox");
    const progFill = document.getElementById("exportProgressFill");
    const progText = document.getElementById("exportProgressText");
    const doneBox = document.getElementById("exportDoneBox");
    const btnStart = document.getElementById("btnStartExport");

    btnStart.disabled = true;
    doneBox.classList.add("hidden");
    progBox.classList.remove("hidden");
    progFill.style.width = "0%";

    const startRes = await fetch("/api/export/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: project.name,
        width: project.width,
        height: project.height,
        fps: project.fps,
        format,
        crf,
      }),
    });
    const startData = await startRes.json();
    if (!startData.ok) {
      progText.textContent = startData.error || "Gagal memulai export.";
      btnStart.disabled = false;
      return;
    }

    const sessionId = startData.sessionId;
    const totalFrames = Math.max(1, Math.round(project.duration * project.fps));
    const offCanvas = document.createElement("canvas");
    offCanvas.width = project.width;
    offCanvas.height = project.height;
    const offCtx = offCanvas.getContext("2d");

    for (let i = 0; i < totalFrames; i++) {
      const t = i / project.fps;
      // Sync videos if any
      for (const l of project.layers) {
        if (l.type === "video" && mediaCache[l.mediaId]) {
          const vid = mediaCache[l.mediaId];
          const localT = Math.max(0, t - l.start);
          vid.currentTime = localT;
          await new Promise((r) => {
            const done = () => {
              vid.removeEventListener("seeked", done);
              r();
            };
            vid.addEventListener("seeked", done);
            setTimeout(done, 120);
          });
        }
      }

      renderScene(offCtx, project, t, mediaCache);
      const blob = await new Promise((r) => offCanvas.toBlob(r, "image/png"));
      await fetch(`/api/export/frame?sessionId=${sessionId}&index=${i}`, {
        method: "POST",
        body: blob,
      });

      const pct = Math.round(((i + 1) / totalFrames) * 100);
      progFill.style.width = pct + "%";
      progText.textContent = `Merender frame ${i + 1} / ${totalFrames} (${pct}%)`;
    }

    progText.textContent = "Mengompresi video via FFmpeg...";
    const finRes = await fetch("/api/export/finish", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId }),
    });
    const finData = await finRes.json();
    btnStart.disabled = false;
    if (finData.ok) {
      progText.textContent = "Render selesai!";
      document.getElementById("exportDonePath").textContent = `Tersimpan di: ${finData.path}`;
      doneBox.classList.remove("hidden");
    } else {
      progText.textContent = finData.error || "FFmpeg error.";
    }
  }

  function refreshAll() {
    document.getElementById("projectNameInput").value = project.name;
    document.getElementById("projectBadge").textContent = `${project.width}×${project.height} • ${project.fps} fps`;
    refreshLayerList();
    refreshTimeline();
    refreshInspector();
    renderFrame();
  }

  async function init() {
    bindUI();
    refreshAll();
    fitViewport();
    try {
      const r = await fetch("/api/health");
      const h = await r.json();
      const pill = document.getElementById("ffmpegStatus");
      if (!h.ffmpeg) {
        pill.textContent = "FFmpeg Missing";
        pill.style.color = "#f87171";
      }
    } catch {}
  }

  init();
})();
