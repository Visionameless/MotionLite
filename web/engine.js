// MotionLite Engine: Cubic-Bezier Easing, Keyframe Interpolation, Parenting & Camera Rig Renderer

window.MotionEngine = (() => {
  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  // Solve cubic-bezier(x1, y1, x2, y2) for progress u in [0, 1]
  function evalCubicBezier(u, x1, y1, x2, y2) {
    if (u <= 0) return 0;
    if (u >= 1) return 1;
    if (x1 === y1 && x2 === y2) return u;

    const sampleX = (t) => ((1 - 3 * x2 + 3 * x1) * t * t * t) + ((3 * x2 - 6 * x1) * t * t) + (3 * x1 * t);
    const sampleDX = (t) => (3 * (1 - 3 * x2 + 3 * x1) * t * t) + (2 * (3 * x2 - 6 * x1) * t) + (3 * x1);
    const sampleY = (t) => ((1 - 3 * y2 + 3 * y1) * t * t * t) + ((3 * y2 - 6 * y1) * t * t) + (3 * y1 * t);

    let t = u;
    for (let i = 0; i < 6; i++) {
      const err = sampleX(t) - u;
      if (Math.abs(err) < 1e-5) break;
      const dx = sampleDX(t);
      if (Math.abs(dx) < 1e-5) break;
      t -= err / dx;
    }

    if (t < 0 || t > 1 || Number.isNaN(t)) {
      let lo = 0, hi = 1;
      t = u;
      for (let i = 0; i < 16; i++) {
        const x = sampleX(t);
        if (Math.abs(x - u) < 1e-5) break;
        if (x < u) lo = t;
        else hi = t;
        t = (lo + hi) * 0.5;
      }
    }
    return sampleY(clamp(t, 0, 1));
  }

  function getPropValue(layer, prop, localTime) {
    const kfs = layer.keyframes && layer.keyframes[prop];
    if (!kfs || kfs.length === 0) {
      return layer[prop];
    }
    if (kfs.length === 1 || localTime <= kfs[0].time) {
      return kfs[0].value;
    }
    const last = kfs[kfs.length - 1];
    if (localTime >= last.time) {
      return last.value;
    }

    for (let i = 0; i < kfs.length - 1; i++) {
      const a = kfs[i];
      const b = kfs[i + 1];
      if (localTime >= a.time && localTime <= b.time) {
        const span = b.time - a.time;
        if (span <= 1e-6) return b.value;
        const u = (localTime - a.time) / span;
        const bz = a.bezier || [0.42, 0, 0.58, 1];
        const eased = evalCubicBezier(u, bz[0], bz[1], bz[2], bz[3]);
        return a.value + (b.value - a.value) * eased;
      }
    }
    return layer[prop];
  }

  function evaluateLayerProps(layer, globalTime) {
    const localTime = globalTime - layer.start;
    return {
      x: getPropValue(layer, "x", localTime),
      y: getPropValue(layer, "y", localTime),
      scaleX: getPropValue(layer, "scaleX", localTime),
      scaleY: getPropValue(layer, "scaleY", localTime),
      rotation: getPropValue(layer, "rotation", localTime),
      opacity: clamp(getPropValue(layer, "opacity", localTime), 0, 100),
      blur: Math.max(0, getPropValue(layer, "blur", localTime) || 0),
    };
  }

  // Deterministic pseudo-random shake for camera rigging
  function cameraShakeOffset(time, amp) {
    if (!amp || amp <= 0) return { dx: 0, dy: 0, drot: 0 };
    const dx = (Math.sin(time * 13.7) * 0.6 + Math.cos(time * 23.1) * 0.4) * amp;
    const dy = (Math.cos(time * 17.3) * 0.6 + Math.sin(time * 29.4) * 0.4) * amp;
    const drot = Math.sin(time * 11.2) * (amp * 0.08);
    return { dx, dy, drot };
  }

  // Build world transform chain (Parent -> Child)
  function applyLayerWorldTransform(ctx, layer, project, globalTime, visited = new Set()) {
    if (visited.has(layer.id)) return;
    visited.add(layer.id);

    if (layer.parentId) {
      const parent = project.layers.find((l) => l.id === layer.parentId);
      if (parent) {
        applyLayerWorldTransform(ctx, parent, project, globalTime, visited);
      }
    }

    const p = evaluateLayerProps(layer, globalTime);
    ctx.translate(p.x, p.y);
    ctx.rotate((p.rotation * Math.PI) / 180);
    ctx.scale(p.scaleX, p.scaleY);
    ctx.translate(-(layer.anchorX || 0), -(layer.anchorY || 0));
  }

  function getWorldMatrix(layer, project, globalTime) {
    const m = new DOMMatrix();
    const chain = [];
    let curr = layer;
    const seen = new Set();
    while (curr && !seen.has(curr.id)) {
      seen.add(curr.id);
      chain.unshift(curr);
      curr = curr.parentId ? project.layers.find((l) => l.id === curr.parentId) : null;
    }
    for (const node of chain) {
      const p = evaluateLayerProps(node, globalTime);
      m.translateSelf(p.x, p.y);
      m.rotateSelf(0, 0, p.rotation);
      m.scaleSelf(p.scaleX, p.scaleY);
      m.translateSelf(-(node.anchorX || 0), -(node.anchorY || 0));
    }
    return m;
  }

  function drawStar(ctx, cx, cy, spikes, outerR, innerR) {
    let rot = (Math.PI / 2) * 3;
    const step = Math.PI / spikes;
    ctx.beginPath();
    ctx.moveTo(cx, cy - outerR);
    for (let i = 0; i < spikes; i++) {
      ctx.lineTo(cx + Math.cos(rot) * outerR, cy + Math.sin(rot) * outerR);
      rot += step;
      ctx.lineTo(cx + Math.cos(rot) * innerR, cy + Math.sin(rot) * innerR);
      rot += step;
    }
    ctx.closePath();
  }

  function drawPolygon(ctx, cx, cy, sides, radius) {
    ctx.beginPath();
    for (let i = 0; i < sides; i++) {
      const angle = (i * 2 * Math.PI) / sides - Math.PI / 2;
      const px = cx + radius * Math.cos(angle);
      const py = cy + radius * Math.sin(angle);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
  }

  function renderLayerContent(ctx, layer, mediaCache) {
    if (layer.type === "shape") {
      const w = layer.width || 240;
      const h = layer.height || 240;
      const r = Math.min(layer.cornerRadius || 0, w / 2, h / 2);

      ctx.beginPath();
      if (layer.shapeType === "circle") {
        ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
      } else if (layer.shapeType === "star") {
        drawStar(ctx, 0, 0, 5, Math.min(w, h) / 2, Math.min(w, h) / 4.2);
      } else if (layer.shapeType === "polygon") {
        drawPolygon(ctx, 0, 0, 6, Math.min(w, h) / 2);
      } else {
        if (ctx.roundRect) {
          ctx.roundRect(-w / 2, -h / 2, w, h, r);
        } else {
          ctx.rect(-w / 2, -h / 2, w, h);
        }
      }

      if (layer.fill) {
        ctx.fillStyle = layer.fill;
        ctx.fill();
      }
      if ((layer.strokeWidth || 0) > 0 && layer.stroke) {
        ctx.lineWidth = layer.strokeWidth;
        ctx.strokeStyle = layer.stroke;
        ctx.stroke();
      }
    } else if (layer.type === "text") {
      const size = layer.fontSize || 72;
      const weight = layer.fontWeight || "600";
      const family = layer.fontFamily || "Inter, Segoe UI, sans-serif";
      ctx.font = `${weight} ${size}px ${family}`;
      ctx.fillStyle = layer.textColor || "#ffffff";
      ctx.textAlign = layer.textAlign || "center";
      ctx.textBaseline = "middle";
      if ("letterSpacing" in ctx) {
        ctx.letterSpacing = `${layer.letterSpacing || 0}px`;
      }
      const lines = (layer.text || "").split("\n");
      const lineHeight = size * 1.2;
      const startY = -((lines.length - 1) * lineHeight) / 2;
      lines.forEach((line, idx) => {
        ctx.fillText(line, 0, startY + idx * lineHeight);
      });
    } else if (layer.type === "image" || layer.type === "video") {
      const media = mediaCache[layer.mediaId];
      if (media && (media.complete || media.readyState >= 2)) {
        const w = layer.width || media.videoWidth || media.naturalWidth || 400;
        const h = layer.height || media.videoHeight || media.naturalHeight || 400;
        ctx.drawImage(media, -w / 2, -h / 2, w, h);
      }
    }
  }

  function renderScene(ctx, project, globalTime, mediaCache) {
    const W = project.width;
    const H = project.height;

    ctx.save();
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = project.bgColor || "#1a0509";
    ctx.fillRect(0, 0, W, H);

    // Move origin to center of composition (Alight Motion coordinate system)
    ctx.translate(W / 2, H / 2);

    // Apply active Camera Rig if present & visible at globalTime
    const cam = project.layers.find(
      (l) => l.type === "camera" && l.visible !== false && globalTime >= l.start && globalTime <= l.end
    );
    if (cam) {
      const cp = evaluateLayerProps(cam, globalTime);
      const shake = cameraShakeOffset(globalTime, cam.cameraShake || 0);
      const zoom = Math.max(0.05, cp.scaleX);
      ctx.scale(zoom, zoom);
      ctx.rotate((-(cp.rotation + shake.drot) * Math.PI) / 180);
      ctx.translate(-(cp.x + shake.dx), -(cp.y + shake.dy));
    }

    // Render bottom-to-top (array end = bottom, array index 0 = top)
    for (let i = project.layers.length - 1; i >= 0; i--) {
      const layer = project.layers[i];
      if (layer.visible === false) continue;
      if (layer.type === "null" || layer.type === "camera") continue;
      if (globalTime < layer.start || globalTime > layer.end) continue;

      const props = evaluateLayerProps(layer, globalTime);
      if (props.opacity <= 0) continue;

      ctx.save();
      applyLayerWorldTransform(ctx, layer, project, globalTime);

      ctx.globalAlpha = props.opacity / 100;
      ctx.globalCompositeOperation = layer.blendMode || "source-over";

      const filters = [];
      if (props.blur > 0) filters.push(`blur(${props.blur}px)`);
      if ((layer.brightness ?? 100) !== 100) filters.push(`brightness(${layer.brightness}%)`);
      if ((layer.contrast ?? 100) !== 100) filters.push(`contrast(${layer.contrast}%)`);
      if ((layer.saturate ?? 100) !== 100) filters.push(`saturate(${layer.saturate}%)`);
      if ((layer.hue ?? 0) !== 0) filters.push(`hue-rotate(${layer.hue}deg)`);
      ctx.filter = filters.length ? filters.join(" ") : "none";

      if ((layer.shadowBlur || 0) > 0) {
        ctx.shadowBlur = layer.shadowBlur;
        ctx.shadowColor = layer.shadowColor || "#e11d48";
      }

      renderLayerContent(ctx, layer, mediaCache);
      ctx.restore();
    }

    ctx.restore();
  }

  return {
    evalCubicBezier,
    getPropValue,
    evaluateLayerProps,
    getWorldMatrix,
    renderScene,
  };
})();
