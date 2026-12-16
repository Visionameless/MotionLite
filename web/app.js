// MotionLite Studio Application Controller

(() => {
  const { evaluateLayerProps, getWorldMatrix, renderScene } = window.MotionEngine;

  let project = createDefaultProject({ empty: true, bgColor: "#000000" });
  let selectedLayerId = null;
  let currentTime = 0;
  let isPlaying = false;
  let isLooping = true;
  let showGuides = true;
  let isMagnet = true;
  let isCanvasSnap = true;
  let isProxyMode = true;
  let previewScale = 0.5;
  let gridMode = "thirds";
  let snapGuideX = null;
  let snapGuideY = null;
  let pxPerSec = 110;
  let mediaCache = {};
  let mediaCacheOriginal = {};
  let isDirty = false;
  let renderQueued = false;

  function scheduleRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => {
      renderQueued = false;
      renderFrame();
    });
  }

  let viewScale = 1;
  let viewOffsetX = 0;
  let viewOffsetY = 0;

  const undoStack = [];
  const redoStack = [];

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
    return {
      name: opts.name || "Untitled Motion",
      width: opts.width || 1080,
      height: opts.height || 1920,
      fps: opts.fps || 24,
      bitrate: opts.bitrate || "",
      duration: opts.duration || 5,
      bgColor: opts.bgColor || "#000000",
      bgTransparent: !!opts.bgTransparent,
      markers: [],
      media: {},
      layers: [],
    };
  }

  function pushUndo() {
    isDirty = true;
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
    if (box.width <= 0 || box.height <= 0) return;
    previewCanvas.width = Math.max(1, Math.round(box.width * previewScale));
    previewCanvas.height = Math.max(1, Math.round(box.height * previewScale));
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

    pCtx.save();
    pCtx.scale(previewScale, previewScale);
    pCtx.translate(viewOffsetX - (project.width * viewScale) / 2, viewOffsetY - (project.height * viewScale) / 2);
    pCtx.scale(viewScale, viewScale);

    pCtx.beginPath();
    pCtx.rect(0, 0, project.width, project.height);
    pCtx.clip();

    if (project.bgTransparent) {
      const sq = 40;
      for (let y = 0; y < project.height; y += sq) {
        for (let x = 0; x < project.width; x += sq) {
          pCtx.fillStyle = ((x / sq + y / sq) % 2 === 0) ? "#18181f" : "#101015";
          pCtx.fillRect(x, y, sq, sq);
        }
      }
    }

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

    oCtx.strokeStyle = "#2f2f3d";
    oCtx.lineWidth = 1;
    oCtx.strokeRect(compLeft, compTop, compW, compH);

    if (showGuides) {
      oCtx.save();
      oCtx.strokeStyle = "rgba(255,255,255,0.18)";
      oCtx.lineWidth = 1;
      if (gridMode === "thirds") {
        oCtx.beginPath();
        for (let i = 1; i <= 2; i++) {
          oCtx.moveTo(compLeft + (compW * i) / 3, compTop);
          oCtx.lineTo(compLeft + (compW * i) / 3, compTop + compH);
          oCtx.moveTo(compLeft, compTop + (compH * i) / 3);
          oCtx.lineTo(compLeft + compW, compTop + (compH * i) / 3);
        }
        oCtx.stroke();
      } else if (gridMode === "golden") {
        const g1 = 0.382;
        const g2 = 0.618;
        oCtx.strokeStyle = "rgba(251, 191, 36, 0.25)";
        oCtx.beginPath();
        [g1, g2].forEach((r) => {
          oCtx.moveTo(compLeft + compW * r, compTop);
          oCtx.lineTo(compLeft + compW * r, compTop + compH);
          oCtx.moveTo(compLeft, compTop + compH * r);
          oCtx.lineTo(compLeft + compW, compTop + compH * r);
        });
        oCtx.stroke();
      } else if (gridMode === "tiktok") {
        // TikTok Safe Zone: top 10%, bottom 28%, right 12%
        const topY = compTop + compH * 0.1;
        const botY = compTop + compH * 0.72;
        const rightX = compLeft + compW * 0.86;
        oCtx.fillStyle = "rgba(225, 29, 72, 0.14)";
        oCtx.fillRect(compLeft, compTop, compW, compH * 0.1);
        oCtx.fillRect(compLeft, botY, compW, compH * 0.28);
        oCtx.fillRect(rightX, topY, compW * 0.14, botY - topY);
        oCtx.strokeStyle = "rgba(225, 29, 72, 0.7)";
        oCtx.strokeRect(compLeft + compW * 0.04, topY, compW * 0.82, botY - topY);
      } else if (gridMode === "igReels") {
        // IG Reels Safe Zone: top 14%, bottom 26%, right 12%
        const topY = compTop + compH * 0.14;
        const botY = compTop + compH * 0.74;
        const rightX = compLeft + compW * 0.87;
        oCtx.fillStyle = "rgba(168, 85, 247, 0.14)";
        oCtx.fillRect(compLeft, compTop, compW, compH * 0.14);
        oCtx.fillRect(compLeft, botY, compW, compH * 0.26);
        oCtx.fillRect(rightX, topY, compW * 0.13, botY - topY);
        oCtx.strokeStyle = "rgba(168, 85, 247, 0.7)";
        oCtx.strokeRect(compLeft + compW * 0.04, topY, compW * 0.83, botY - topY);
      } else if (gridMode === "diagonal") {
        oCtx.beginPath();
        oCtx.moveTo(compLeft, compTop);
        oCtx.lineTo(compLeft + compW, compTop + compH);
        oCtx.moveTo(compLeft + compW, compTop);
        oCtx.lineTo(compLeft, compTop + compH);
        oCtx.stroke();
      } else if (gridMode === "square") {
        oCtx.beginPath();
        for (let i = 1; i < 6; i++) {
          oCtx.moveTo(compLeft + (compW * i) / 6, compTop);
          oCtx.lineTo(compLeft + (compW * i) / 6, compTop + compH);
          oCtx.moveTo(compLeft, compTop + (compH * i) / 6);
          oCtx.lineTo(compLeft + compW, compTop + (compH * i) / 6);
        }
        oCtx.stroke();
      } else {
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
      }
      oCtx.restore();
    }

    if (snapGuideX !== null) {
      oCtx.save();
      oCtx.strokeStyle = "#38bdf8";
      oCtx.lineWidth = 1;
      const sx = viewOffsetX + snapGuideX * viewScale;
      oCtx.beginPath();
      oCtx.moveTo(sx, compTop);
      oCtx.lineTo(sx, compTop + compH);
      oCtx.stroke();
      oCtx.restore();
    }
    if (snapGuideY !== null) {
      oCtx.save();
      oCtx.strokeStyle = "#38bdf8";
      oCtx.lineWidth = 1;
      const sy = viewOffsetY + snapGuideY * viewScale;
      oCtx.beginPath();
      oCtx.moveTo(compLeft, sy);
      oCtx.lineTo(compLeft + compW, sy);
      oCtx.stroke();
      oCtx.restore();
    }

    const layer = getSelectedLayer();
    if (!layer || currentTime < layer.start || currentTime > layer.end) return;

    const m = getWorldMatrix(layer, project, currentTime);
    const toScreen = (lx, ly) => {
      const pt = m.transformPoint(new DOMPoint(lx, ly));
      return { x: viewOffsetX + pt.x * viewScale, y: viewOffsetY + pt.y * viewScale };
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
    if (layer.type === "shape") return { w: layer.width || 240, h: layer.height || 240 };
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

  // RESIZABLE PANELS + PERSISTENCE
  function initSplitters() {
    const panelLeft = document.getElementById("panelLeft");
    const panelRight = document.getElementById("panelRight");
    const timelineArea = document.getElementById("timelineArea");

    const saved = JSON.parse(localStorage.getItem("motionlite_layout") || "{}");
    if (saved.leftW) panelLeft.style.width = saved.leftW + "px";
    if (saved.rightW) panelRight.style.width = saved.rightW + "px";
    if (saved.timelineH) timelineArea.style.height = saved.timelineH + "px";

    const saveLayout = () => {
      localStorage.setItem(
        "motionlite_layout",
        JSON.stringify({
          leftW: panelLeft.getBoundingClientRect().width,
          rightW: panelRight.getBoundingClientRect().width,
          timelineH: timelineArea.getBoundingClientRect().height,
        })
      );
    };

    function bindColSplitter(el, targetPanel, isLeft) {
      el.addEventListener("mousedown", (e) => {
        e.preventDefault();
        el.classList.add("active");
        const startX = e.clientX;
        const startW = targetPanel.getBoundingClientRect().width;
        const onMove = (me) => {
          const dx = me.clientX - startX;
          const nextW = isLeft ? startW + dx : startW - dx;
          targetPanel.style.width = Math.max(170, Math.min(500, nextW)) + "px";
          fitViewport();
        };
        const onUp = () => {
          el.classList.remove("active");
          window.removeEventListener("mousemove", onMove);
          window.removeEventListener("mouseup", onUp);
          saveLayout();
        };
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
      });
    }

    bindColSplitter(document.getElementById("splitterLeft"), panelLeft, true);
    bindColSplitter(document.getElementById("splitterRight"), panelRight, false);

    const sBottom = document.getElementById("splitterBottom");
    sBottom.addEventListener("mousedown", (e) => {
      e.preventDefault();
      sBottom.classList.add("active");
      const startY = e.clientY;
      const startH = timelineArea.getBoundingClientRect().height;
      const onMove = (me) => {
        const dy = startY - me.clientY;
        timelineArea.style.height = Math.max(120, Math.min(480, startH + dy)) + "px";
        fitViewport();
      };
      const onUp = () => {
        sBottom.classList.remove("active");
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        saveLayout();
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    });
  }

  // UI THEME CUSTOMIZER
  const THEME_PRESETS = {
    crimson: { accent: "#e11d48", panel: "#121217", bg: "#0b0b0e", surface: "#18181f" },
    oled: { accent: "#e11d48", panel: "#050507", bg: "#000000", surface: "#0e0e13" },
    capcut: { accent: "#06b6d4", panel: "#111318", bg: "#090a0d", surface: "#181c24" },
    alight: { accent: "#8b5cf6", panel: "#12101a", bg: "#0a0910", surface: "#1b1827" },
    emerald: { accent: "#10b981", panel: "#0e1513", bg: "#080c0b", surface: "#15201d" },
    mono: { accent: "#71717a", panel: "#121212", bg: "#090909", surface: "#1c1c1c" },
  };

  function hexToRgba(hex, alpha) {
    const clean = hex.replace("#", "");
    const r = parseInt(clean.slice(0, 2), 16) || 225;
    const g = parseInt(clean.slice(2, 4), 16) || 29;
    const b = parseInt(clean.slice(4, 6), 16) || 72;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function applyTheme(t, save = true) {
    const root = document.documentElement.style;
    root.setProperty("--accent", t.accent);
    root.setProperty("--accent-hover", t.accent);
    root.setProperty("--accent-soft", hexToRgba(t.accent, 0.18));
    root.setProperty("--bg-panel", t.panel);
    root.setProperty("--bg-root", t.bg);
    root.setProperty("--bg-surface", t.surface);

    document.getElementById("uiAccentColor").value = t.accent;
    document.getElementById("uiPanelColor").value = t.panel;
    document.getElementById("uiBgColor").value = t.bg;
    document.getElementById("uiSurfaceColor").value = t.surface;

    if (save) localStorage.setItem("motionlite_theme", JSON.stringify(t));
  }

  function initTheme() {
    const saved = localStorage.getItem("motionlite_theme");
    if (saved) {
      try {
        applyTheme(JSON.parse(saved), false);
      } catch {}
    }
  }

  // TIMELINE & LAYER LIST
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

    rulerCanvas.width = timelineTracksWrap.clientWidth;
    rulerCanvas.height = 26;
    const scrollX = timelineTracksWrap.scrollLeft;
    rCtx.clearRect(0, 0, rulerCanvas.width, 26);
    rCtx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--bg-panel") || "#121217";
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
      if (isMajor) rCtx.fillText(`${Math.round(t)}s`, x + 3, 13);
    }

    // Draw Markers on Ruler
    (project.markers || []).forEach((mk) => {
      const mx = mk.time * pxPerSec - scrollX;
      if (mx < -10 || mx > rulerCanvas.width + 10) return;
      rCtx.fillStyle = mk.color || "#38bdf8";
      rCtx.beginPath();
      rCtx.moveTo(mx, 0);
      rCtx.lineTo(mx + 8, 0);
      rCtx.lineTo(mx + 8, 10);
      rCtx.lineTo(mx, 14);
      rCtx.closePath();
      rCtx.fill();
    });

    timelineLabelsEl.innerHTML = "";
    timelineTracksEl.innerHTML = "";

    // Marker vertical lines
    (project.markers || []).forEach((mk) => {
      const line = document.createElement("div");
      line.className = "tl-marker-line";
      line.style.left = mk.time * pxPerSec + "px";
      timelineTracksEl.appendChild(line);
    });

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

      bar.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        e.stopPropagation();
        selectLayer(layer.id);
        const menu = document.getElementById("tlContextMenu");
        menu.style.left = Math.min(window.innerWidth - 200, e.clientX) + "px";
        menu.style.top = Math.min(window.innerHeight - 230, e.clientY) + "px";
        menu.classList.remove("hidden");
      });

      bar.addEventListener("mousedown", (e) => {
        if (e.button !== 0) return;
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
            let ns = Math.max(0, Math.min(project.duration - dur, origStart + dt));
            if (isMagnet) {
              const snapS = snapTime(ns, layer.id);
              const snapE = snapTime(ns + dur, layer.id);
              if (snapS !== ns) ns = snapS;
              else if (snapE !== ns + dur) ns = snapE - dur;
            }
            layer.start = ns;
            layer.end = ns + dur;
          } else if (mode === "left") {
            let ns = Math.max(0, Math.min(origEnd - 0.1, origStart + dt));
            if (isMagnet) ns = snapTime(ns, layer.id);
            layer.start = Math.min(origEnd - 0.1, ns);
          } else {
            let ne = Math.max(origStart + 0.1, origEnd + dt);
            if (isMagnet) ne = snapTime(ne, layer.id);
            layer.end = Math.max(origStart + 0.1, ne);
            syncDurationToLongestLayer();
          }
          refreshTimeline();
          scheduleRender();
        };
        const onUp = () => {
          window.removeEventListener("mousemove", onMove);
          window.removeEventListener("mouseup", onUp);
        };
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
      });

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

  function syncDurationToLongestLayer() {
    if (!project.layers.length) return;
    const maxEnd = Math.max(1, ...project.layers.map((l) => l.end || 0));
    project.duration = Number(maxEnd.toFixed(2));
  }

  function cutLeftSelected() {
    const l = getSelectedLayer();
    if (!l || currentTime <= l.start + 0.05 || currentTime >= l.end - 0.05) return;
    pushUndo();
    l.start = currentTime;
    syncDurationToLongestLayer();
    refreshAll();
  }

  function cutRightSelected() {
    const l = getSelectedLayer();
    if (!l || currentTime <= l.start + 0.05 || currentTime >= l.end - 0.05) return;
    pushUndo();
    l.end = currentTime;
    syncDurationToLongestLayer();
    refreshAll();
  }

  function snapTime(t, ignoreLayerId) {
    const threshold = 10 / pxPerSec;
    const targets = [0, currentTime, project.duration];
    (project.markers || []).forEach((m) => targets.push(m.time));
    project.layers.forEach((l) => {
      if (l.id !== ignoreLayerId) {
        targets.push(l.start, l.end);
      }
    });
    let best = t;
    let bestDist = threshold;
    for (const tgt of targets) {
      const d = Math.abs(t - tgt);
      if (d < bestDist) {
        bestDist = d;
        best = tgt;
      }
    }
    return best;
  }

  function addMarkerAtPlayhead() {
    pushUndo();
    project.markers = project.markers || [];
    const existingIdx = project.markers.findIndex((m) => Math.abs(m.time - currentTime) < 0.05);
    if (existingIdx >= 0) {
      project.markers.splice(existingIdx, 1);
    } else {
      project.markers.push({ id: uid(), time: Number(currentTime.toFixed(3)), label: "Beat", color: "#38bdf8" });
    }
    refreshTimeline();
  }

  function seekTo(sec) {
    currentTime = Math.max(0, Math.min(project.duration, sec));
    project.layers.forEach((l) => {
      if ((l.type === "video" || l.type === "audio") && mediaCache[l.mediaId]) {
        const med = mediaCache[l.mediaId];
        const spd = l.audioSpeed || 1;
        const pitchRate = Math.pow(2, (l.audioPitch || 0) / 12);
        med.playbackRate = Math.max(0.25, Math.min(4, spd * pitchRate));
        med.volume = Math.max(0, Math.min(1, (l.audioVol ?? 100) / 100));
        const localT = Math.max(0, currentTime - l.start) * spd;
        const active = currentTime >= l.start && currentTime <= l.end;
        if (isPlaying && active) {
          if (med.paused) med.play().catch(() => {});
          if (Math.abs(med.currentTime - localT) > 0.28) med.currentTime = localT;
        } else {
          if (!med.paused) med.pause();
          if (l.type === "video" && Math.abs(med.currentTime - localT) > 0.04) med.currentTime = localT;
        }
      }
    });
    updatePlayheadUI();
    refreshInspectorValues();
    scheduleRender();
  }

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
    document.getElementById("propFlipH").checked = !!layer.flipH;
    document.getElementById("propFlipV").checked = !!layer.flipV;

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

    document.getElementById("shapeProps").classList.toggle("hidden", layer.type !== "shape");
    document.getElementById("textProps").classList.toggle("hidden", layer.type !== "text");
    document.getElementById("cameraProps").classList.toggle("hidden", layer.type !== "camera");
    document.getElementById("audioProps").classList.toggle("hidden", layer.type !== "audio" && layer.type !== "video");
    document.getElementById("ccApplyAllRow").classList.toggle("hidden", !layer.isCC);
    const contentHint = document.getElementById("contentEmptyHint");
    if (contentHint) {
      const hasContent = ["shape", "text", "camera", "audio", "video"].includes(layer.type);
      contentHint.classList.toggle("hidden", hasContent);
    }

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
      document.getElementById("propLineHeight").value = layer.lineHeight ?? 1.2;
      document.getElementById("propTextAlign").value = layer.textAlign || "center";
      document.getElementById("propTextAnim").value = layer.textAnim || "none";
      document.getElementById("propTextAnimDur").value = layer.textAnimDur ?? 1.0;
      document.getElementById("propTextAnimCurve").value = layer.textAnimCurve || "easeOut";
      document.getElementById("propTextBgColor").value = layer.textBgColor || "#e11d48";
    } else if (layer.type === "camera") {
      document.getElementById("propCameraShake").value = layer.cameraShake || 0;
    }

    if (layer.type === "audio" || layer.type === "video") {
      document.getElementById("propAudioVol").value = layer.audioVol ?? 100;
      document.getElementById("propAudioPitch").value = layer.audioPitch ?? 0;
      document.getElementById("propVoiceFilter").value = layer.voiceFilter || "none";
      document.getElementById("propAudioSpeed").value = layer.audioSpeed ?? 1;
      document.getElementById("propNoiseReduce").checked = !!layer.noiseReduce;
      document.getElementById("propVoiceEnhance").checked = !!layer.voiceEnhance;
    }

    document.getElementById("propAnchorX").value = layer.anchorX || 0;
    document.getElementById("propAnchorY").value = layer.anchorY || 0;
    document.getElementById("propFilterPreset").value = layer.filterPreset || "none";
    document.getElementById("propFilterIntensity").value = layer.filterIntensity ?? 100;
    document.getElementById("propRadialBlur").value = layer.radialBlur || 0;
    document.getElementById("propBrightness").value = layer.brightness ?? 100;
    document.getElementById("propContrast").value = layer.contrast ?? 100;
    document.getElementById("propSaturate").value = layer.saturate ?? 100;
    document.getElementById("propHue").value = layer.hue ?? 0;
    document.getElementById("propTemp").value = layer.temp || 0;
    document.getElementById("propTint").value = layer.tint || 0;
    if (window._lrWheels) {
      window._lrWheels.shadow.setHex(layer.wheelShadow || "#808080");
      window._lrWheels.mid.setHex(layer.wheelMid || "#808080");
      window._lrWheels.high.setHex(layer.wheelHigh || "#808080");
    }
    document.getElementById("propGradeMaskOnly").checked = !!layer.gradeMaskOnly;
    document.getElementById("propMaskEnabled").checked = !!layer.maskEnabled;
    document.getElementById("propMaskShape").value = layer.maskShape || "rect";
    document.getElementById("propMaskFeather").value = layer.maskFeather || 0;
    document.getElementById("propMaskX").value = layer.maskX || 0;
    document.getElementById("propMaskY").value = layer.maskY || 0;
    document.getElementById("propMaskW").value = layer.maskW || 400;
    document.getElementById("propMaskH").value = layer.maskH || 400;
    document.getElementById("propMaskInvert").checked = !!layer.maskInvert;
    document.getElementById("propChromaEnabled").checked = !!layer.chromaEnabled;
    document.getElementById("propChromaColor").value = layer.chromaColor || "#00ff00";
    document.getElementById("propChromaSim").value = layer.chromaSim ?? 35;
    document.getElementById("propChromaSmooth").value = layer.chromaSmooth ?? 12;
    document.getElementById("propOverlayFx").value = layer.overlayFx || "none";
    document.getElementById("propOverlayInt").value = layer.overlayInt ?? 75;
    document.getElementById("propShadowBlur").value = layer.shadowBlur || 0;
    document.getElementById("propShadowColor").value = layer.shadowColor || "#e11d48";
    document.getElementById("propGlowIntensity").value = layer.glowIntensity ?? 1;
    document.getElementById("propRgbSplit").value = layer.rgbSplit || 0;
    document.getElementById("propGlitch").value = layer.glitch || 0;
    document.getElementById("propVignette").value = layer.vignette || 0;
    document.getElementById("propGrain").value = layer.grain || 0;
    document.getElementById("propOscillateAmp").value = layer.oscillateAmp || 0;
    document.getElementById("propOscillateFreq").value = layer.oscillateFreq ?? 2;
    document.getElementById("propSwingAmp").value = layer.swingAmp || 0;
    document.getElementById("propSwingFreq").value = layer.swingFreq ?? 1.5;
    document.getElementById("propWaveAmp").value = layer.waveAmp || 0;
    document.getElementById("propDirBlur").value = layer.dirBlur || 0;
    document.getElementById("propScanlines").value = layer.scanlines || 0;
    document.getElementById("propInvert").value = layer.invert || 0;
    document.getElementById("propPixelate").value = layer.pixelate || 0;

    document.getElementById("propTransInType").value = layer.transInType || "none";
    document.getElementById("propTransInDur").value = layer.transInDur ?? 0.5;
    document.getElementById("propTransOutType").value = layer.transOutType || "none";
    document.getElementById("propTransOutDur").value = layer.transOutDur ?? 0.5;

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

    document.getElementById("amPadMoveVal").textContent = `${Math.round(p.x)}, ${Math.round(p.y)}`;
    document.getElementById("amPadZoomVal").textContent = `${(Math.round(p.scaleX * 100) / 100).toFixed(2)}x`;
    document.getElementById("amPadRotVal").textContent = `${Math.round(p.rotation)}°`;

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
      if (existing) existing.value = val;
      else {
        kfs.push({ time: localT, value: val, bezier: [0.42, 0, 0.58, 1] });
        kfs.sort((a, b) => a.time - b.time);
      }
      if (!vpDrag) refreshTimeline();
    } else {
      layer[prop] = val;
    }
    refreshInspectorValues();
    scheduleRender();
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

    if (idx >= 0) kfs.splice(idx, 1);
    else {
      const curVal = evaluateLayerProps(layer, currentTime)[prop];
      kfs.push({ time: localT, value: curVal, bezier: [0.42, 0, 0.58, 1] });
      kfs.sort((a, b) => a.time - b.time);
    }
    refreshTimeline();
    refreshInspectorValues();
    refreshGraphEditor();
  }

  function getActiveSegmentKf() {
    const layer = getSelectedLayer();
    const prop = document.getElementById("graphPropSelect").value;
    if (!layer || !layer.keyframes || !layer.keyframes[prop] || layer.keyframes[prop].length < 2) return null;
    const kfs = layer.keyframes[prop];
    const localT = currentTime - layer.start;
    for (let i = 0; i < kfs.length - 1; i++) {
      if (localT >= kfs[i].time - 0.01 && localT <= kfs[i + 1].time + 0.01) return kfs[i];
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
      flipH: false,
      flipV: false,
      filterPreset: "none",
      filterIntensity: 100,
      blur: 0,
      brightness: 100,
      contrast: 100,
      saturate: 100,
      hue: 0,
      shadowBlur: 0,
      shadowColor: "#e11d48",
      rgbSplit: 0,
      glitch: 0,
      vignette: 0,
      grain: 0,
      pixelate: 0,
      transInType: "none",
      transInDur: 0.5,
      transOutType: "none",
      transOutDur: 0.5,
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
    mediaCacheOriginal = {};
    Object.entries(project.media || {}).forEach(([id, item]) => {
      if (item.type === "image") {
        const img = new Image();
        img.onload = () => scheduleRender();
        img.src = item.dataUrl;
        mediaCache[id] = img;
        mediaCacheOriginal[id] = img;
      } else if (item.type === "audio") {
        const aud = new Audio(item.origUrl || item.dataUrl);
        aud.preload = "auto";
        mediaCache[id] = aud;
      } else if (item.type === "video") {
        const prevVid = document.createElement("video");
        prevVid.muted = false;
        prevVid.preload = "auto";
        prevVid.playsInline = true;
        prevVid.src = (isProxyMode && (item.proxyUrl || item.proxyDataUrl))
          ? (item.proxyUrl || item.proxyDataUrl)
          : (item.origUrl || item.dataUrl);
        prevVid.onloadeddata = () => scheduleRender();
        prevVid.onseeked = () => scheduleRender();
        mediaCache[id] = prevVid;

        const origVid = document.createElement("video");
        origVid.muted = true;
        origVid.preload = "auto";
        origVid.playsInline = true;
        origVid.src = item.origUrl || item.dataUrl;
        mediaCacheOriginal[id] = origVid;
      }
    });
  }

  async function refreshElements() {
    const list = document.getElementById("elementList");
    if (!list) return;
    try {
      const res = await fetch("/api/elements");
      const data = await res.json();
      list.innerHTML = "";
      if (!data.elements.length) {
        list.innerHTML = `<p class="hint" style="padding:4px;">Belum ada Element tersimpan.</p>`;
        return;
      }
      data.elements.forEach((el) => {
        const row = document.createElement("div");
        row.className = "elem-row";
        row.innerHTML = `<span title="${el.name}">🧩 ${el.name}</span>`;
        const btnAdd = document.createElement("button");
        btnAdd.className = "mini-btn";
        btnAdd.textContent = "+";
        btnAdd.title = "Masukkan Element ke Project";
        btnAdd.onclick = () => insertElement(el.element);
        const btnDel = document.createElement("button");
        btnDel.className = "mini-btn danger";
        btnDel.textContent = "✕";
        btnDel.title = "Hapus Element";
        btnDel.onclick = async () => {
          await fetch("/api/element/delete", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ filename: el.filename }),
          });
          refreshElements();
        };
        row.append(btnAdd, btnDel);
        list.appendChild(row);
      });
    } catch {}
  }

  function insertElement(elemData) {
    if (!elemData || !Array.isArray(elemData.layers)) return;
    pushUndo();
    const idMap = {};
    const cloned = JSON.parse(JSON.stringify(elemData.layers));
    cloned.forEach((l) => {
      const oldId = l.id;
      l.id = uid();
      idMap[oldId] = l.id;
    });
    cloned.forEach((l) => {
      if (l.parentId && idMap[l.parentId]) l.parentId = idMap[l.parentId];
      else l.parentId = "";
      const dur = l.end - l.start;
      l.start = currentTime;
      l.end = currentTime + dur;
      if (l.end > project.duration) project.duration = Number(l.end.toFixed(2));
    });
    Object.entries(elemData.media || {}).forEach(([mid, mObj]) => {
      project.media[mid] = mObj;
    });
    project.layers.unshift(...cloned);
    restoreMediaFromProject();
    selectedLayerId = cloned[0]?.id || null;
    refreshAll();
  }

  async function saveAsElement() {
    if (!project.layers.length) {
      alert("Tambahkan minimal 1 layer sebelum menyimpan Element.");
      return;
    }
    const defaultName = getSelectedLayer()?.name || project.name || "Element";
    const name = prompt("Nama Element (bisa dipakai ulang di project lain):", defaultName);
    if (!name) return;
    const layersToSave = getSelectedLayer() ? [getSelectedLayer()] : project.layers;
    const usedMedia = {};
    layersToSave.forEach((l) => {
      if (l.mediaId && project.media[l.mediaId]) usedMedia[l.mediaId] = project.media[l.mediaId];
    });
    await fetch("/api/element/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: name.trim(), element: { layers: layersToSave, media: usedMedia } }),
    });
    refreshElements();
  }

  let lastTick = 0;
  function tick(ts) {
    if (!isPlaying) return;
    if (!lastTick) lastTick = ts;
    const dt = (ts - lastTick) / 1000;
    lastTick = ts;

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
    } else {
      Object.values(mediaCache).forEach((m) => {
        if (m && typeof m.pause === "function") m.pause();
      });
    }
  }

  // VIEWPORT INTERACTION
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
        vpDrag = { mode: "rotate", center, startAngle, origRot: evaluateLayerProps(layer, currentTime).rotation };
        return;
      }

      const corners = [
        toScreen(-box.w / 2, -box.h / 2),
        toScreen(box.w / 2, -box.h / 2),
        toScreen(box.w / 2, box.h / 2),
        toScreen(-box.w / 2, box.h / 2),
      ];
      if (corners.some((pt) => Math.hypot(sx - pt.x, sy - pt.y) < 12)) {
        pushUndo();
        const center = toScreen(0, 0);
        const startDist = Math.max(10, Math.hypot(sx - center.x, sy - center.y));
        const p = evaluateLayerProps(layer, currentTime);
        vpDrag = { mode: "scale", center, startDist, origSX: p.scaleX, origSY: p.scaleY };
        return;
      }
    }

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
    } else {
      selectLayer(null);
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
      scheduleRender();
    } else if (vpDrag.mode === "move" && layer) {
      const dx = (sx - vpDrag.startX) / viewScale;
      const dy = (sy - vpDrag.startY) / viewScale;
      let nx = Math.round(vpDrag.origX + dx);
      let ny = Math.round(vpDrag.origY + dy);
      snapGuideX = null;
      snapGuideY = null;
      if (isCanvasSnap) {
        const thresh = 14 / viewScale;
        const xTargets = [0, -project.width * 0.42, project.width * 0.42];
        const yTargets = [0, -project.height * 0.42, project.height * 0.42];
        for (const tx of xTargets) {
          if (Math.abs(nx - tx) < thresh) {
            nx = Math.round(tx);
            snapGuideX = tx;
            break;
          }
        }
        for (const ty of yTargets) {
          if (Math.abs(ny - ty) < thresh) {
            ny = Math.round(ty);
            snapGuideY = ty;
            break;
          }
        }
      }
      setAnimatableProp("x", nx);
      setAnimatableProp("y", ny);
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
    if (vpDrag) {
      vpDrag = null;
      snapGuideX = null;
      snapGuideY = null;
      refreshTimeline();
      renderOverlay();
    }
  });

  overlayCanvas.addEventListener("wheel", (e) => {
    if (e.ctrlKey) {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.1 : 0.9;
      viewScale = Math.max(0.1, Math.min(4, viewScale * factor));
      renderFrame();
    } else if (e.shiftKey) {
      const layer = getSelectedLayer();
      if (!layer) return;
      e.preventDefault();
      const p = evaluateLayerProps(layer, currentTime);
      if (e.altKey) {
        setAnimatableProp("rotation", Math.round((p.rotation + (e.deltaY < 0 ? 3 : -3)) * 10) / 10);
      } else {
        const f = e.deltaY < 0 ? 1.05 : 0.95;
        setAnimatableProp("scaleX", Math.max(0.05, Number((p.scaleX * f).toFixed(2))));
        setAnimatableProp("scaleY", Math.max(0.05, Number((p.scaleY * f).toFixed(2))));
      }
    }
  });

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

    document.querySelectorAll(".preset-btn:not(.theme-preset)").forEach((btn) => {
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
      if (btn.id === "btnAutoCC") return;
      btn.onclick = () => {
        const type = btn.dataset.add;
        if (type === "image") document.getElementById("fileImageInput").click();
        else if (type === "video") document.getElementById("fileVideoInput").click();
        else if (type === "audio") document.getElementById("fileAudioInput").click();
        else addLayer(type);
      };
    });

    document.getElementById("fileAudioInput").onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      e.target.value = "";
      const pill = document.getElementById("ffmpegStatus");
      pill.textContent = "Mengunggah Audio...";
      const upRes = await fetch(`/api/media/upload?name=${encodeURIComponent(file.name)}&proxy=0`, {
        method: "POST",
        body: file,
      });
      const upData = await upRes.json();
      pill.textContent = "FFmpeg Ready";
      if (!upData.ok) return;

      const mediaId = uid();
      project.media[mediaId] = {
        type: "audio",
        origUrl: upData.origUrl,
        origPath: upData.origPath,
        name: file.name,
      };
      const aud = new Audio(upData.origUrl);
      aud.preload = "auto";
      aud.onloadedmetadata = () => {
        mediaCache[mediaId] = aud;
        const dur = Math.max(1, Math.min(300, Math.round(aud.duration * 10) / 10));
        addLayer("audio", {
          name: "🎵 " + file.name,
          mediaId,
          end: dur,
          audioVol: 100,
          audioPitch: 0,
          audioSpeed: 1,
          voiceFilter: "none",
          noiseReduce: false,
          voiceEnhance: false,
        });
        syncDurationToLongestLayer();
        refreshAll();
      };
    };

    // Auto Subtitle / Caption Modal
    document.getElementById("btnAutoCC").onclick = () => {
      document.getElementById("autoCCStart").value = currentTime.toFixed(1);
      document.getElementById("autoCCModal").classList.remove("hidden");
    };
    document.getElementById("btnCancelAutoCC").onclick = () => {
      document.getElementById("autoCCModal").classList.add("hidden");
    };
    document.getElementById("btnGenerateAutoCC").onclick = () => {
      const raw = document.getElementById("autoCCText").value.trim();
      if (!raw) return;
      const lines = raw.split(/\n+|(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
      let t = parseFloat(document.getElementById("autoCCStart").value) || 0;
      const step = Math.max(0.3, parseFloat(document.getElementById("autoCCStep").value) || 1.5);
      pushUndo();
      lines.forEach((line, i) => {
        project.layers.unshift({
          id: uid(),
          name: `CC ${i + 1}: ${line.slice(0, 14)}`,
          type: "text",
          isCC: true,
          visible: true,
          parentId: "",
          start: Number(t.toFixed(2)),
          end: Number((t + step).toFixed(2)),
          x: 0,
          y: Math.round(project.height * 0.25),
          scaleX: 1,
          scaleY: 1,
          rotation: 0,
          opacity: 100,
          text: line,
          fontFamily: "'Arial Black', Impact, sans-serif",
          fontSize: 64,
          fontWeight: "800",
          textColor: "#ffffff",
          letterSpacing: 1,
          lineHeight: 1.2,
          textAlign: "center",
          textAnim: "wordPop",
          textAnimDur: Math.min(0.6, step * 0.6),
          textAnimCurve: "overshoot",
          textBgColor: "#e11d48",
          shadowBlur: 18,
          shadowColor: "#000000",
          keyframes: {},
        });
        t += step;
      });
      syncDurationToLongestLayer();
      document.getElementById("autoCCModal").classList.add("hidden");
      selectedLayerId = project.layers[0]?.id || null;
      refreshAll();
    };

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

    document.getElementById("fileVideoInput").onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      e.target.value = "";
      const pill = document.getElementById("ffmpegStatus");
      pill.textContent = isProxyMode ? "Membuat Proxy Video..." : "Mengunggah Video...";
      let upData = null;
      try {
        const res = await fetch(`/api/media/upload?name=${encodeURIComponent(file.name)}&proxy=${isProxyMode ? 1 : 0}`, {
          method: "POST",
          body: file,
        });
        upData = await res.json();
      } catch {}
      pill.textContent = "FFmpeg Ready";
      if (!upData || !upData.ok) return;

      const mediaId = uid();
      project.media[mediaId] = {
        type: "video",
        origUrl: upData.origUrl,
        proxyUrl: upData.proxyUrl || null,
        origPath: upData.origPath,
        name: file.name,
      };

      const origVid = document.createElement("video");
      origVid.muted = true;
      origVid.preload = "auto";
      origVid.playsInline = true;
      origVid.src = upData.origUrl;
      mediaCacheOriginal[mediaId] = origVid;

      const vid = document.createElement("video");
      vid.muted = false;
      vid.preload = "auto";
      vid.playsInline = true;
      let added = false;
      vid.onloadeddata = () => {
        if (added) {
          scheduleRender();
          return;
        }
        added = true;
        mediaCache[mediaId] = vid;
        const scaleFit = Math.min(900 / (vid.videoWidth || 900), 900 / (vid.videoHeight || 900), 1);
        const dur = Number.isFinite(vid.duration) && vid.duration > 0
          ? Math.max(1, Math.min(300, Math.round(vid.duration * 10) / 10))
          : 5;
        addLayer("video", {
          name: file.name,
          mediaId,
          end: dur,
          width: Math.round((vid.videoWidth || 1280) * scaleFit),
          height: Math.round((vid.videoHeight || 720) * scaleFit),
          audioVol: 100,
          audioPitch: 0,
          audioSpeed: 1,
          voiceFilter: "none",
          noiseReduce: false,
          voiceEnhance: false,
        });
        syncDurationToLongestLayer();
        refreshAll();
      };
      vid.onseeked = () => scheduleRender();
      vid.src = upData.proxyUrl || upData.origUrl;
    };

    document.getElementById("btnAddFont").onclick = () => {
      document.getElementById("fileFontInput").click();
    };
    document.getElementById("fileFontInput").onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      e.target.value = "";
      const fontName = file.name.replace(/\.(ttf|otf|woff2?)$/i, "").replace(/[^a-zA-Z0-9_-]/g, "_");
      const buf = await file.arrayBuffer();
      const ff = new FontFace(fontName, buf);
      await ff.load();
      document.fonts.add(ff);

      const sel = document.getElementById("propFontFamily");
      const opt = document.createElement("option");
      opt.value = fontName;
      opt.textContent = `${fontName} (Custom)`;
      sel.appendChild(opt);
      sel.value = fontName;

      const l = getSelectedLayer();
      if (l && l.type === "text") {
        l.fontFamily = fontName;
        scheduleRender();
      }
    };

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
    document.getElementById("propFlipH").onchange = (e) => {
      const l = getSelectedLayer();
      if (l) {
        pushUndo();
        l.flipH = e.target.checked;
        renderFrame();
      }
    };
    document.getElementById("propFlipV").onchange = (e) => {
      const l = getSelectedLayer();
      if (l) {
        pushUndo();
        l.flipV = e.target.checked;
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
      ["propLineHeight", "lineHeight", parseFloat],
      ["propTextAlign", "textAlign", String],
      ["propTextAnim", "textAnim", String],
      ["propTextAnimDur", "textAnimDur", parseFloat],
      ["propTextAnimCurve", "textAnimCurve", String],
      ["propTextBgColor", "textBgColor", String],
      ["propCameraShake", "cameraShake", parseFloat],
      ["propAudioVol", "audioVol", parseFloat],
      ["propAudioPitch", "audioPitch", parseFloat],
      ["propVoiceFilter", "voiceFilter", String],
      ["propAudioSpeed", "audioSpeed", parseFloat],
      ["propFilterPreset", "filterPreset", String],
      ["propFilterIntensity", "filterIntensity", parseFloat],
      ["propRadialBlur", "radialBlur", parseFloat],
      ["propBrightness", "brightness", parseFloat],
      ["propContrast", "contrast", parseFloat],
      ["propSaturate", "saturate", parseFloat],
      ["propHue", "hue", parseFloat],
      ["propTemp", "temp", parseFloat],
      ["propTint", "tint", parseFloat],
      ["propMaskShape", "maskShape", String],
      ["propMaskFeather", "maskFeather", parseFloat],
      ["propMaskX", "maskX", parseFloat],
      ["propMaskY", "maskY", parseFloat],
      ["propMaskW", "maskW", parseFloat],
      ["propMaskH", "maskH", parseFloat],
      ["propChromaColor", "chromaColor", String],
      ["propChromaSim", "chromaSim", parseFloat],
      ["propChromaSmooth", "chromaSmooth", parseFloat],
      ["propOverlayFx", "overlayFx", String],
      ["propOverlayInt", "overlayInt", parseFloat],
      ["propShadowBlur", "shadowBlur", parseFloat],
      ["propShadowColor", "shadowColor", String],
      ["propGlowIntensity", "glowIntensity", parseFloat],
      ["propRgbSplit", "rgbSplit", parseFloat],
      ["propGlitch", "glitch", parseFloat],
      ["propVignette", "vignette", parseFloat],
      ["propGrain", "grain", parseFloat],
      ["propOscillateAmp", "oscillateAmp", parseFloat],
      ["propOscillateFreq", "oscillateFreq", parseFloat],
      ["propSwingAmp", "swingAmp", parseFloat],
      ["propSwingFreq", "swingFreq", parseFloat],
      ["propWaveAmp", "waveAmp", parseFloat],
      ["propDirBlur", "dirBlur", parseFloat],
      ["propScanlines", "scanlines", parseFloat],
      ["propInvert", "invert", parseFloat],
      ["propPixelate", "pixelate", parseFloat],
      ["propTransInType", "transInType", String],
      ["propTransInDur", "transInDur", parseFloat],
      ["propTransOutType", "transOutType", String],
      ["propTransOutDur", "transOutDur", parseFloat],
    ];
    const ccStyleProps = new Set([
      "fontFamily", "fontSize", "textColor", "fontWeight", "letterSpacing", "lineHeight",
      "textAlign", "textAnim", "textAnimDur", "textAnimCurve", "textBgColor", "shadowBlur", "shadowColor"
    ]);
    directProps.forEach(([elId, prop, parser]) => {
      const el = document.getElementById(elId);
      if (!el) return;
      const evt = el.tagName === "SELECT" ? "change" : "input";
      el.addEventListener(evt, () => {
        const l = getSelectedLayer();
        if (!l) return;
        const val = parser(el.value);
        l[prop] = val;
        if (l.isCC && ccStyleProps.has(prop) && document.getElementById("propApplyAllCC").checked) {
          project.layers.forEach((other) => {
            if (other.isCC) other[prop] = val;
          });
        }
        scheduleRender();
      });
    });

    // Lightroom Circular Color Wheels
    window._lrWheels = {
      shadow: window.LightroomWheel.create(document.getElementById("wheelShadowCanvas"), (hex) => {
        const l = getSelectedLayer();
        if (l) { l.wheelShadow = hex; scheduleRender(); }
      }),
      mid: window.LightroomWheel.create(document.getElementById("wheelMidCanvas"), (hex) => {
        const l = getSelectedLayer();
        if (l) { l.wheelMid = hex; scheduleRender(); }
      }),
      high: window.LightroomWheel.create(document.getElementById("wheelHighCanvas"), (hex) => {
        const l = getSelectedLayer();
        if (l) { l.wheelHigh = hex; scheduleRender(); }
      }),
    };

    // Alight Motion Rig Pads (Move, Zoom, Rotate)
    function bindAmPad(el, mode) {
      el.addEventListener("mousedown", (e) => {
        const l = getSelectedLayer();
        if (!l) return;
        e.preventDefault();
        pushUndo();
        const startX = e.clientX;
        const startY = e.clientY;
        const p = evaluateLayerProps(l, currentTime);
        const onMove = (me) => {
          const dx = me.clientX - startX;
          const dy = me.clientY - startY;
          if (mode === "move") {
            setAnimatableProp("x", Math.round(p.x + dx * 2));
            setAnimatableProp("y", Math.round(p.y + dy * 2));
          } else if (mode === "zoom") {
            const f = Math.max(0.05, Number((p.scaleX + dx * 0.01).toFixed(2)));
            setAnimatableProp("scaleX", f);
            setAnimatableProp("scaleY", f);
          } else if (mode === "rot") {
            setAnimatableProp("rotation", Math.round((p.rotation + dx * 1.2) * 10) / 10);
          }
        };
        const onUp = () => {
          window.removeEventListener("mousemove", onMove);
          window.removeEventListener("mouseup", onUp);
          refreshTimeline();
        };
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
      });
    }
    bindAmPad(document.getElementById("amPadMove"), "move");
    bindAmPad(document.getElementById("amPadZoom"), "zoom");
    bindAmPad(document.getElementById("amPadRot"), "rot");

    // Shift + Scroll on any numeric input
    document.querySelectorAll(".num-input").forEach((inp) => {
      inp.addEventListener("wheel", (e) => {
        if (!e.shiftKey) return;
        e.preventDefault();
        const step = parseFloat(inp.step) || 1;
        const cur = parseFloat(inp.value) || 0;
        const next = Number((cur + (e.deltaY < 0 ? step : -step)).toFixed(3));
        inp.value = next;
        inp.dispatchEvent(new Event("change"));
        inp.dispatchEvent(new Event("input"));
      });
    });

    [
      ["propGradeMaskOnly", "gradeMaskOnly"],
      ["propMaskEnabled", "maskEnabled"],
      ["propMaskInvert", "maskInvert"],
      ["propNoiseReduce", "noiseReduce"],
      ["propVoiceEnhance", "voiceEnhance"],
    ].forEach(([elId, prop]) => {
      document.getElementById(elId).onchange = (e) => {
        const l = getSelectedLayer();
        if (l) {
          pushUndo();
          l[prop] = e.target.checked;
          scheduleRender();
        }
      };
    });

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
    document.getElementById("btnCutLeft").onclick = cutLeftSelected;
    document.getElementById("btnCutRight").onclick = cutRightSelected;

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
    document.getElementById("btnCanvasSnap").onclick = (e) => {
      isCanvasSnap = !isCanvasSnap;
      e.target.classList.toggle("active", isCanvasSnap);
    };
    document.getElementById("previewQuality").onchange = (e) => {
      previewScale = parseFloat(e.target.value) || 0.5;
      fitViewport();
    };
    document.getElementById("btnProxyMode").onclick = (e) => {
      isProxyMode = !isProxyMode;
      e.target.classList.toggle("active", isProxyMode);
    };

    // Context menu & empty space deselect
    const ctxMenu = document.getElementById("tlContextMenu");
    window.addEventListener("click", () => ctxMenu.classList.add("hidden"));
    ctxMenu.querySelectorAll("button").forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        ctxMenu.classList.add("hidden");
        const act = btn.dataset.ctx;
        if (act === "cutLeft") cutLeftSelected();
        else if (act === "cutRight") cutRightSelected();
        else if (act === "split") splitSelected();
        else if (act === "duplicate") duplicateSelected();
        else if (act === "up") document.getElementById("btnLayerUp").click();
        else if (act === "down") document.getElementById("btnLayerDown").click();
        else if (act === "marker") addMarkerAtPlayhead();
        else if (act === "delete") deleteSelected();
        else if (act === "toggleVis") {
          const l = getSelectedLayer();
          if (l) {
            pushUndo();
            l.visible = l.visible === false ? true : false;
            refreshAll();
          }
        }
      };
    });

    layerListEl.addEventListener("mousedown", (e) => {
      if (e.target === layerListEl) selectLayer(null);
    });
    timelineTracksWrap.addEventListener("mousedown", (e) => {
      if (e.target === timelineTracksWrap || e.target === timelineTracksEl) selectLayer(null);
    });
    document.getElementById("btnZoomFit").onclick = fitViewport;
    document.getElementById("btnUndo").onclick = undo;
    document.getElementById("btnRedo").onclick = redo;
    document.getElementById("projectNameInput").oninput = (e) => {
      project.name = e.target.value;
    };

    // Theme UI modal
    document.getElementById("btnThemeUI").onclick = () => {
      document.getElementById("themeModal").classList.remove("hidden");
    };
    document.getElementById("btnCloseTheme").onclick = () => {
      document.getElementById("themeModal").classList.add("hidden");
    };
    document.querySelectorAll(".theme-preset").forEach((btn) => {
      btn.onclick = () => applyTheme(THEME_PRESETS[btn.dataset.theme]);
    });
    ["uiAccentColor", "uiPanelColor", "uiBgColor", "uiSurfaceColor"].forEach((id) => {
      document.getElementById(id).oninput = () => {
        applyTheme({
          accent: document.getElementById("uiAccentColor").value,
          panel: document.getElementById("uiPanelColor").value,
          bg: document.getElementById("uiBgColor").value,
          surface: document.getElementById("uiSurfaceColor").value,
        });
      };
    });
    document.getElementById("btnResetLayout").onclick = () => {
      localStorage.removeItem("motionlite_layout");
      document.getElementById("panelLeft").style.width = "245px";
      document.getElementById("panelRight").style.width = "300px";
      document.getElementById("timelineArea").style.height = "220px";
      fitViewport();
    };

    // New Project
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
      project = createDefaultProject({ empty: true, width: w, height: h, fps, duration: dur, bgColor: bg, name });
      selectedLayerId = null;
      currentTime = 0;
      document.getElementById("newProjectModal").classList.add("hidden");
      refreshAll();
      fitViewport();
    };

    document.getElementById("propChromaEnabled").onchange = (e) => {
      const l = getSelectedLayer();
      if (l) {
        pushUndo();
        l.chromaEnabled = e.target.checked;
        scheduleRender();
      }
    };

    document.getElementById("btnSaveElement").onclick = saveAsElement;
    document.getElementById("btnNewElementProj").onclick = () => {
      project = createDefaultProject({
        name: "Element_Transparent",
        width: 1080,
        height: 1080,
        fps: 24,
        duration: 3,
        bgTransparent: true,
      });
      selectedLayerId = null;
      currentTime = 0;
      refreshAll();
      fitViewport();
    };

    document.getElementById("gridMode").onchange = (e) => {
      gridMode = e.target.value;
      renderOverlay();
    };

    document.getElementById("btnProjectSettings").onclick = () => {
      document.getElementById("setProjWidth").value = project.width;
      document.getElementById("setProjHeight").value = project.height;
      document.getElementById("setProjFps").value = project.fps;
      document.getElementById("setProjBitrate").value = project.bitrate || "";
      document.getElementById("setProjDur").value = project.duration;
      document.getElementById("setProjBg").value = project.bgColor || "#000000";
      document.getElementById("setProjTransparent").checked = !!project.bgTransparent;
      document.getElementById("projectSettingsModal").classList.remove("hidden");
    };
    document.getElementById("btnCloseProjSettings").onclick = () => {
      document.getElementById("projectSettingsModal").classList.add("hidden");
    };
    document.getElementById("btnAutoFitDur").onclick = () => {
      const maxEnd = project.layers.reduce((m, l) => Math.max(m, l.end || 0), 1);
      document.getElementById("setProjDur").value = Number(maxEnd.toFixed(2));
    };
    document.getElementById("btnApplyProjSettings").onclick = () => {
      pushUndo();
      project.width = Math.max(128, parseInt(document.getElementById("setProjWidth").value, 10) || 1080);
      project.height = Math.max(128, parseInt(document.getElementById("setProjHeight").value, 10) || 1920);
      project.fps = parseInt(document.getElementById("setProjFps").value, 10) || 24;
      project.bitrate = document.getElementById("setProjBitrate").value;
      project.duration = Math.max(1, parseFloat(document.getElementById("setProjDur").value) || 5);
      project.bgColor = document.getElementById("setProjBg").value;
      project.bgTransparent = document.getElementById("setProjTransparent").checked;
      document.getElementById("projectSettingsModal").classList.add("hidden");
      refreshAll();
      fitViewport();
    };

    document.getElementById("btnMagnet").onclick = (e) => {
      isMagnet = !isMagnet;
      e.target.classList.toggle("active", isMagnet);
    };
    document.getElementById("btnAddMarker").onclick = addMarkerAtPlayhead;

    document.getElementById("btnProjectHub").onclick = openProjectHub;
    document.getElementById("btnHubEmpty").onclick = () => {
      document.getElementById("projectHubModal").classList.add("hidden");
    };
    document.getElementById("btnHubNew").onclick = () => {
      document.getElementById("projectHubModal").classList.add("hidden");
      document.getElementById("newProjectModal").classList.remove("hidden");
    };

    document.getElementById("btnSaveProject").onclick = saveProject;
    document.getElementById("btnCloseOpen").onclick = () => {
      document.getElementById("openProjectModal").classList.add("hidden");
    };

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
      } else if (e.key === "Escape") {
        selectLayer(null);
        document.getElementById("tlContextMenu").classList.add("hidden");
      } else if (e.key === "Delete") {
        deleteSelected();
      } else if (e.key.toLowerCase() === "s") {
        splitSelected();
      } else if (e.key === "[") {
        cutLeftSelected();
      } else if (e.key === "]") {
        cutRightSelected();
      } else if (e.key.toLowerCase() === "m") {
        addMarkerAtPlayhead();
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
    syncDurationToLongestLayer();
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
    syncDurationToLongestLayer();
    refreshAll();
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

  async function openProjectHub() {
    const hub = document.getElementById("projectHubModal");
    const grid = document.getElementById("hubProjectGrid");
    const autoBanner = document.getElementById("autosaveBanner");
    hub.classList.remove("hidden");
    grid.innerHTML = `<p class="hint">Memuat project...</p>`;
    try {
      const autoRes = await fetch("/api/project/autosave-check");
      const autoData = await autoRes.json();
      if (autoData.exists && autoData.project && autoData.project.layers && autoData.project.layers.length > 0) {
        autoBanner.classList.remove("hidden");
        document.getElementById("btnRestoreAutosave").onclick = () => {
          project = autoData.project;
          selectedLayerId = project.layers[0]?.id || null;
          currentTime = 0;
          restoreMediaFromProject();
          refreshAll();
          fitViewport();
          hub.classList.add("hidden");
        };
      } else {
        autoBanner.classList.add("hidden");
      }

      const res = await fetch("/api/projects");
      const data = await res.json();
      grid.innerHTML = "";
      if (!data.projects.length) {
        grid.innerHTML = `<p class="hint">Belum ada project tersimpan. Klik <b>+ Create Project</b> atau <b>Kanvas Kosong</b> untuk mulai.</p>`;
        return;
      }
      data.projects.forEach((p) => {
        const card = document.createElement("div");
        card.className = "hub-card";
        const dt = new Date(p.modified * 1000).toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "numeric" });
        card.innerHTML = `
          <div class="hub-card-title">${p.name}</div>
          <div class="hub-card-meta">${p.width}×${p.height} • ${p.fps}fps • ${p.duration}s</div>
          <div class="hub-card-meta">${p.layers} layers • ${dt}</div>
          <div class="hub-card-btns">
            <button class="btn btn-primary hub-open">Open</button>
            <button class="btn btn-ghost hub-rename">Rename</button>
            <button class="btn btn-ghost hub-del">Hapus</button>
          </div>
        `;
        card.querySelector(".hub-open").onclick = async () => {
          const r = await fetch(`/api/project?name=${encodeURIComponent(p.filename)}`);
          const d = await r.json();
          if (d.project) {
            project = d.project;
            selectedLayerId = project.layers[0]?.id || null;
            currentTime = 0;
            restoreMediaFromProject();
            refreshAll();
            fitViewport();
            hub.classList.add("hidden");
          }
        };
        card.querySelector(".hub-rename").onclick = async () => {
          const newName = prompt("Nama project baru:", p.name);
          if (!newName || newName.trim() === p.name) return;
          await fetch("/api/project/rename", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ filename: p.filename, newName: newName.trim() }),
          });
          openProjectHub();
        };
        card.querySelector(".hub-del").onclick = async () => {
          if (!confirm(`Hapus project "${p.name}"?`)) return;
          await fetch("/api/project/delete", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ filename: p.filename }),
          });
          openProjectHub();
        };
        grid.appendChild(card);
      });
    } catch {
      grid.innerHTML = `<p class="hint">Gagal memuat daftar project.</p>`;
    }
  }

  async function openProjectModal() {
    openProjectHub();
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
        bitrate: project.bitrate || "",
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

    const exportMedia = Object.keys(mediaCacheOriginal).length ? mediaCacheOriginal : mediaCache;

    // Ensure all original video elements have metadata/first frame loaded before export loop
    for (const l of project.layers) {
      if (l.type === "video" && exportMedia[l.mediaId]) {
        const vid = exportMedia[l.mediaId];
        vid.pause();
        if (vid.readyState < 2) {
          await new Promise((r) => {
            const onReady = () => {
              vid.removeEventListener("loadeddata", onReady);
              r();
            };
            vid.addEventListener("loadeddata", onReady);
            setTimeout(onReady, 4000);
          });
        }
      }
    }

    for (let i = 0; i < totalFrames; i++) {
      const t = i / project.fps;
      for (const l of project.layers) {
        if (l.type === "video" && l.visible !== false && t >= l.start - 0.05 && t <= l.end + 0.05 && exportMedia[l.mediaId]) {
          const vid = exportMedia[l.mediaId];
          const targetT = Math.max(0, (t - l.start) * (l.audioSpeed || 1));
          if (Math.abs(vid.currentTime - targetT) > 0.002) {
            await new Promise((r) => {
              let settled = false;
              const done = () => {
                if (settled) return;
                settled = true;
                vid.removeEventListener("seeked", done);
                r();
              };
              vid.addEventListener("seeked", done);
              vid.currentTime = targetT;
              setTimeout(done, 2500);
            });
          }
        }
      }

      renderScene(offCtx, project, t, exportMedia);
      const blob = await new Promise((r) => offCanvas.toBlob(r, "image/png"));
      await fetch(`/api/export/frame?sessionId=${sessionId}&index=${i}`, {
        method: "POST",
        body: blob,
      });

      const pct = Math.round(((i + 1) / totalFrames) * 100);
      progFill.style.width = pct + "%";
      progText.textContent = `Merender frame ${i + 1} / ${totalFrames} (${pct}%)`;
    }

    const audioTracks = [];
    project.layers.forEach((l) => {
      if ((l.type === "audio" || l.type === "video") && l.visible !== false && (l.audioVol ?? 100) > 0) {
        const m = project.media[l.mediaId];
        if (m && m.origPath) {
          audioTracks.push({
            path: m.origPath,
            start: l.start || 0,
            end: l.end || project.duration,
            volume: l.audioVol ?? 100,
            speed: l.audioSpeed ?? 1,
            noiseReduce: !!l.noiseReduce,
            voiceEnhance: !!l.voiceEnhance,
            voiceFilter: l.voiceFilter || "none",
          });
        }
      }
    });

    progText.textContent = "Mengompresi video & audio via FFmpeg...";
    const finRes = await fetch("/api/export/finish", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, audioTracks }),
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

  function sendAutosave() {
    if (!isDirty) return;
    isDirty = false;
    fetch("/api/project/autosave", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ project }),
    }).catch(() => {});
  }

  async function init() {
    initTheme();
    initSplitters();
    bindUI();
    refreshAll();
    fitViewport();
    refreshElements();
    openProjectHub();
    setInterval(sendAutosave, 15000);
    window.addEventListener("beforeunload", () => {
      if (isDirty) {
        navigator.sendBeacon("/api/project/autosave", JSON.stringify({ project }));
      }
    });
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
