// MotionLite Engine: Keyframes, Parenting, Camera Rig, CapCut Filters, Transitions & FX

window.MotionEngine = (() => {
  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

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
    if (!kfs || kfs.length === 0) return layer[prop];
    if (kfs.length === 1 || localTime <= kfs[0].time) return kfs[0].value;
    const last = kfs[kfs.length - 1];
    if (localTime >= last.time) return last.value;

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

  function cameraShakeOffset(time, amp) {
    if (!amp || amp <= 0) return { dx: 0, dy: 0, drot: 0 };
    const dx = (Math.sin(time * 13.7) * 0.6 + Math.cos(time * 23.1) * 0.4) * amp;
    const dy = (Math.cos(time * 17.3) * 0.6 + Math.sin(time * 29.4) * 0.4) * amp;
    const drot = Math.sin(time * 11.2) * (amp * 0.08);
    return { dx, dy, drot };
  }

  function applyLayerWorldTransform(ctx, layer, project, globalTime, visited = new Set()) {
    if (visited.has(layer.id)) return;
    visited.add(layer.id);

    if (layer.parentId) {
      const parent = project.layers.find((l) => l.id === layer.parentId);
      if (parent) applyLayerWorldTransform(ctx, parent, project, globalTime, visited);
    }

    const p = evaluateLayerProps(layer, globalTime);
    ctx.translate(p.x, p.y);
    ctx.rotate((p.rotation * Math.PI) / 180);
    ctx.scale(p.scaleX * (layer.flipH ? -1 : 1), p.scaleY * (layer.flipV ? -1 : 1));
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
      m.scaleSelf(p.scaleX * (node.flipH ? -1 : 1), p.scaleY * (node.flipV ? -1 : 1));
      m.translateSelf(-(node.anchorX || 0), -(node.anchorY || 0));
    }
    return m;
  }

  // CapCut-style Filter Presets -> CSS Filter string
  function buildFilterString(layer, blurPx) {
    const filters = [];
    if (blurPx > 0) filters.push(`blur(${blurPx}px)`);

    let bright = layer.brightness ?? 100;
    let contrast = layer.contrast ?? 100;
    let sat = layer.saturate ?? 100;
    let hue = layer.hue ?? 0;
    let sepia = 0;
    let gray = 0;

    const preset = layer.filterPreset || "none";
    const amt = clamp((layer.filterIntensity ?? 100) / 100, 0, 1);

    if (preset === "cinematic") {
      contrast += 18 * amt;
      sat += 15 * amt;
      hue -= 8 * amt;
    } else if (preset === "vintage") {
      sepia += 45 * amt;
      contrast -= 10 * amt;
      bright += 5 * amt;
    } else if (preset === "bw") {
      gray += 100 * amt;
      contrast += 35 * amt;
    } else if (preset === "cyberpunk") {
      sat += 65 * amt;
      contrast += 22 * amt;
      hue += 28 * amt;
    } else if (preset === "sunset") {
      sepia += 30 * amt;
      sat += 35 * amt;
      hue -= 14 * amt;
    } else if (preset === "arctic") {
      sat -= 20 * amt;
      bright += 8 * amt;
      hue += 18 * amt;
    } else if (preset === "matte") {
      contrast -= 22 * amt;
      bright += 10 * amt;
      sat -= 15 * amt;
    } else if (preset === "sepia") {
      sepia += 85 * amt;
    } else if (preset === "crimson") {
      contrast += 28 * amt;
      sat += 20 * amt;
      hue -= 18 * amt;
      bright -= 6 * amt;
    }

    if (bright !== 100) filters.push(`brightness(${Math.max(0, bright)}%)`);
    if (contrast !== 100) filters.push(`contrast(${Math.max(0, contrast)}%)`);
    if (sat !== 100) filters.push(`saturate(${Math.max(0, sat)}%)`);
    if (hue !== 0) filters.push(`hue-rotate(${hue}deg)`);
    if (sepia > 0) filters.push(`sepia(${sepia}%)`);
    if (gray > 0) filters.push(`grayscale(${gray}%)`);
    if ((layer.invert || 0) > 0) filters.push(`invert(${layer.invert}%)`);

    return filters.length ? filters.join(" ") : "none";
  }

  // Evaluate In & Out transitions
  function evaluateTransition(layer, globalTime, compW, compH) {
    const res = { dx: 0, dy: 0, scale: 1, rot: 0, alpha: 1, wipe: null, glitchBoost: 0 };
    const localT = globalTime - layer.start;
    const remT = layer.end - globalTime;

    const applyTrans = (type, p, isOut) => {
      // p = 0 at boundary, 1 at full visibility
      const e = evalCubicBezier(clamp(p, 0, 1), 0.16, 1, 0.3, 1);
      const inv = 1 - e;
      const sign = isOut ? -1 : 1;

      if (type === "fade") res.alpha *= e;
      else if (type === "slideLeft") res.dx += compW * inv * sign;
      else if (type === "slideRight") res.dx -= compW * inv * sign;
      else if (type === "slideUp") res.dy += compH * inv * sign;
      else if (type === "slideDown") res.dy -= compH * inv * sign;
      else if (type === "zoomIn") {
        res.scale *= isOut ? 1 + inv * 1.2 : 0.15 + 0.85 * e;
        res.alpha *= e;
      } else if (type === "zoomOut") {
        res.scale *= isOut ? 0.15 + 0.85 * e : 1 + inv * 1.2;
        res.alpha *= e;
      } else if (type === "spinIn" || type === "spinOut") {
        res.rot += 180 * inv * sign;
        res.scale *= 0.2 + 0.8 * e;
        res.alpha *= e;
      } else if (type === "wipeRight") {
        res.wipe = { dir: "right", progress: e, isOut };
      } else if (type === "wipeLeft") {
        res.wipe = { dir: "left", progress: e, isOut };
      } else if (type === "glitch") {
        res.glitchBoost = Math.max(res.glitchBoost, inv * 90);
        res.alpha *= clamp(e * 1.4, 0, 1);
      }
    };

    const inType = layer.transInType || "none";
    const inDur = layer.transInDur || 0;
    if (inType !== "none" && inDur > 0 && localT < inDur) {
      applyTrans(inType, localT / inDur, false);
    }

    const outType = layer.transOutType || "none";
    const outDur = layer.transOutDur || 0;
    if (outType !== "none" && outDur > 0 && remT < outDur) {
      applyTrans(outType, remT / outDur, true);
    }

    return res;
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

  const lastVideoFrame = {};

  const CURVE_MAP = {
    linear: [0, 0, 1, 1],
    easeOut: [0, 0, 0.58, 1],
    easeInOut: [0.42, 0, 0.58, 1],
    snap: [0.16, 1, 0.3, 1],
    overshoot: [0.34, 1.56, 0.64, 1],
  };

  function renderLayerContent(ctx, layer, mediaCache, localTime = 0) {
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
        if (ctx.roundRect) ctx.roundRect(-w / 2, -h / 2, w, h, r);
        else ctx.rect(-w / 2, -h / 2, w, h);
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
      const anim = layer.textAnim || "none";
      const animDur = Math.max(0.1, layer.textAnimDur || 1.0);
      const bz = CURVE_MAP[layer.textAnimCurve || "easeOut"] || CURVE_MAP.easeOut;
      const p = clamp(localTime / animDur, 0, 1);
      const eased = evalCubicBezier(p, bz[0], bz[1], bz[2], bz[3]);

      ctx.font = `${weight} ${size}px ${family}`;
      ctx.fillStyle = layer.textColor || "#ffffff";
      ctx.textAlign = layer.textAlign || "center";
      ctx.textBaseline = "middle";

      let spacing = layer.letterSpacing || 0;
      if (anim === "tracking") {
        spacing = spacing + (1 - eased) * 40;
      }
      if ("letterSpacing" in ctx) ctx.letterSpacing = `${spacing}px`;

      let rawText = layer.text || "";
      const lineHeight = size * (layer.lineHeight || 1.2);
      const lines = rawText.split("\n");
      const totalH = lines.length * lineHeight;
      const startY = -((lines.length - 1) * lineHeight) / 2;

      if (anim === "typewriter") {
        const count = Math.floor(p * rawText.length + 0.001);
        rawText = rawText.slice(0, count);
      } else if (anim === "popIn") {
        ctx.scale(eased, eased);
      } else if (anim === "kineticZoom") {
        const sc = 2.6 - 1.6 * eased;
        ctx.scale(sc, sc);
        ctx.globalAlpha *= clamp(p * 2.2, 0, 1);
      } else if (anim === "fadeUp") {
        ctx.globalAlpha *= eased;
        ctx.translate(0, (1 - eased) * 60);
      } else if (anim === "slideMask") {
        const maxW = Math.max(...lines.map((l) => ctx.measureText(l).width), 200) + 80;
        ctx.beginPath();
        ctx.rect(-maxW / 2, -totalH / 2 - 12, maxW, totalH + 24);
        ctx.clip();
        ctx.translate(0, (1 - eased) * (totalH + 20));
      } else if (anim === "highlightBox") {
        const maxW = Math.max(...lines.map((l) => ctx.measureText(l).width), 120) + 40;
        ctx.save();
        ctx.fillStyle = layer.textBgColor || "#e11d48";
        ctx.fillRect(-maxW / 2, -totalH / 2 - 8, maxW * eased, totalH + 16);
        ctx.restore();
      } else if (anim === "wordPop") {
        const words = rawText.split(/\s+/);
        const visibleCount = Math.max(1, Math.ceil(p * words.length));
        rawText = words.slice(0, visibleCount).join(" ");
        const wordFrac = (p * words.length) % 1;
        const popScale = p >= 1 ? 1 : 0.85 + 0.25 * evalCubicBezier(wordFrac, 0.34, 1.56, 0.64, 1);
        ctx.scale(popScale, popScale);
      } else if (anim === "wave") {
        ctx.translate(0, Math.sin(localTime * 5) * 14);
      } else if (anim === "glitch" && p < 1) {
        ctx.translate(Math.sin(localTime * 90) * (1 - p) * 24, 0);
      } else if (anim === "neonFlicker") {
        const flick = Math.sin(localTime * 42) * Math.cos(localTime * 19);
        if (flick < -0.55) ctx.globalAlpha *= 0.25;
      }

      const drawLines = rawText.split("\n");
      const dStartY = -((drawLines.length - 1) * lineHeight) / 2;
      drawLines.forEach((line, idx) => {
        ctx.fillText(line, 0, dStartY + idx * lineHeight);
      });
    } else if (layer.type === "image") {
      const media = mediaCache[layer.mediaId];
      if (media && media.complete) {
        const w = layer.width || media.naturalWidth || 400;
        const h = layer.height || media.naturalHeight || 400;
        ctx.drawImage(media, -w / 2, -h / 2, w, h);
      }
    } else if (layer.type === "video") {
      const media = mediaCache[layer.mediaId];
      if (media) {
        const vw = media.videoWidth || layer.width || 400;
        const vh = media.videoHeight || layer.height || 400;
        const w = layer.width || vw;
        const h = layer.height || vh;

        if (media.readyState >= 2) {
          let cacheC = lastVideoFrame[layer.mediaId];
          if (!cacheC) {
            cacheC = document.createElement("canvas");
            lastVideoFrame[layer.mediaId] = cacheC;
          }
          if (cacheC.width !== vw || cacheC.height !== vh) {
            cacheC.width = vw;
            cacheC.height = vh;
          }
          cacheC.getContext("2d").drawImage(media, 0, 0, vw, vh);
          ctx.drawImage(media, -w / 2, -h / 2, w, h);
        } else if (lastVideoFrame[layer.mediaId]) {
          ctx.drawImage(lastVideoFrame[layer.mediaId], -w / 2, -h / 2, w, h);
        }
      }
    }
  }

  // Reusable offscreen buffer for pixelate / RGB split / glitch
  let fxCanvas = null;
  let fxCtx = null;
  function getFxBuffer(w, h) {
    if (!fxCanvas) {
      fxCanvas = document.createElement("canvas");
      fxCtx = fxCanvas.getContext("2d");
    }
    if (fxCanvas.width !== w || fxCanvas.height !== h) {
      fxCanvas.width = w;
      fxCanvas.height = h;
    }
    fxCtx.clearRect(0, 0, w, h);
    return { fxCanvas, fxCtx };
  }

  function hexToRgb(hex) {
    const c = (hex || "#00ff00").replace("#", "");
    return {
      r: parseInt(c.slice(0, 2), 16) || 0,
      g: parseInt(c.slice(2, 4), 16) || 255,
      b: parseInt(c.slice(4, 6), 16) || 0,
    };
  }

  function applyChromaKey(bCtx, W, H, keyHex, sim, smooth) {
    const img = bCtx.getImageData(0, 0, W, H);
    const d = img.data;
    const key = hexToRgb(keyHex);
    const simDist = (sim / 100) * 255 * 1.3;
    const smDist = Math.max(1, (smooth / 100) * 255 * 0.8);

    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] === 0) continue;
      const dr = d[i] - key.r;
      const dg = d[i + 1] - key.g;
      const db = d[i + 2] - key.b;
      const dist = Math.sqrt(dr * dr + dg * dg + db * db);
      if (dist < simDist) {
        d[i + 3] = 0;
      } else if (dist < simDist + smDist) {
        const f = (dist - simDist) / smDist;
        d[i + 3] = Math.round(d[i + 3] * f);
      }
    }
    bCtx.putImageData(img, 0, 0);
  }

  function drawOverlayFx(ctx, W, H, type, intensity, globalTime) {
    const amt = clamp((intensity ?? 75) / 100, 0, 1);
    if (amt <= 0 || !type || type === "none") return;

    ctx.save();
    ctx.translate(-W / 2, -H / 2);
    if (type === "lightLeak") {
      ctx.globalCompositeOperation = "screen";
      const shift = Math.sin(globalTime * 1.4) * W * 0.25;
      const g = ctx.createLinearGradient(shift, 0, W + shift, H);
      g.addColorStop(0, `rgba(56, 189, 248, ${0.55 * amt})`);
      g.addColorStop(0.5, `rgba(244, 63, 94, ${0.45 * amt})`);
      g.addColorStop(1, `rgba(251, 191, 36, ${0.55 * amt})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    } else if (type === "vhs") {
      const barY = ((globalTime * 180) % (H + 80)) - 40;
      ctx.fillStyle = `rgba(255, 255, 255, ${0.14 * amt})`;
      ctx.fillRect(0, barY, W, 24);
      ctx.fillStyle = `rgba(0, 255, 255, ${0.08 * amt})`;
      ctx.fillRect(0, barY + 6, W, 6);
    } else if (type === "flashPulse") {
      const pulse = Math.pow(Math.max(0, Math.sin(globalTime * Math.PI * 3)), 6);
      ctx.globalCompositeOperation = "screen";
      ctx.fillStyle = `rgba(255, 255, 255, ${pulse * amt * 0.85})`;
      ctx.fillRect(0, 0, W, H);
    }
    ctx.restore();
  }

  let maskCanvas = null;
  let maskCtx = null;
  function getMaskBuffer(w, h) {
    if (!maskCanvas) {
      maskCanvas = document.createElement("canvas");
      maskCtx = maskCanvas.getContext("2d");
    }
    if (maskCanvas.width !== w || maskCanvas.height !== h) {
      maskCanvas.width = w;
      maskCanvas.height = h;
    }
    maskCtx.clearRect(0, 0, w, h);
    return { maskCanvas, maskCtx };
  }

  function applyShapeMask(bCtx, W, H, layer) {
    const { maskCanvas: mCan, maskCtx: mCtx } = getMaskBuffer(W, H);
    const mx = W / 2 + (layer.maskX || 0);
    const my = H / 2 + (layer.maskY || 0);
    const mw = Math.max(10, layer.maskW || 400);
    const mh = Math.max(10, layer.maskH || 400);
    const shape = layer.maskShape || "rect";
    const feather = Math.max(0, layer.maskFeather || 0);

    mCtx.save();
    mCtx.translate(mx, my);
    if (feather > 0) mCtx.filter = `blur(${feather}px)`;
    mCtx.fillStyle = "#ffffff";
    mCtx.beginPath();
    if (shape === "circle") {
      mCtx.ellipse(0, 0, mw / 2, mh / 2, 0, 0, Math.PI * 2);
    } else if (shape === "star") {
      drawStar(mCtx, 0, 0, 5, Math.min(mw, mh) / 2, Math.min(mw, mh) / 4.2);
    } else if (shape === "polygon") {
      drawPolygon(mCtx, 0, 0, 6, Math.min(mw, mh) / 2);
    } else {
      mCtx.rect(-mw / 2, -mh / 2, mw, mh);
    }
    mCtx.fill();
    mCtx.restore();

    bCtx.save();
    bCtx.globalCompositeOperation = layer.maskInvert ? "destination-out" : "destination-in";
    bCtx.drawImage(mCan, 0, 0);
    bCtx.restore();
  }

  function renderScene(ctx, project, globalTime, mediaCache) {
    const W = project.width;
    const H = project.height;

    ctx.save();
    ctx.clearRect(0, 0, W, H);
    if (!project.bgTransparent) {
      ctx.fillStyle = project.bgColor || "#000000";
      ctx.fillRect(0, 0, W, H);
    }

    ctx.translate(W / 2, H / 2);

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

    let maxVignette = 0;
    let maxGrain = 0;

    for (let i = project.layers.length - 1; i >= 0; i--) {
      const layer = project.layers[i];
      if (layer.visible === false) continue;
      if (layer.type === "null" || layer.type === "camera" || layer.type === "audio") continue;
      if (globalTime < layer.start || globalTime > layer.end) continue;

      const props = evaluateLayerProps(layer, globalTime);
      const trans = evaluateTransition(layer, globalTime, W, H);
      const finalAlpha = (props.opacity / 100) * trans.alpha;
      if (finalAlpha <= 0) continue;

      maxVignette = Math.max(maxVignette, layer.vignette || 0);
      maxGrain = Math.max(maxGrain, layer.grain || 0);

      const rgbSplit = layer.rgbSplit || 0;
      const glitchAmt = Math.max(layer.glitch || 0, trans.glitchBoost);
      const pixelate = layer.pixelate || 0;
      const waveAmp = layer.waveAmp || 0;
      const dirBlur = layer.dirBlur || 0;
      const radialBlur = layer.radialBlur || 0;
      const scanlines = layer.scanlines || 0;
      const chromaOn = !!layer.chromaEnabled;
      const maskOn = !!layer.maskEnabled;
      const needsOffscreen =
        rgbSplit > 0 || glitchAmt > 0 || pixelate > 1 || waveAmp > 0 || dirBlur > 0 || radialBlur > 0 || scanlines > 0 || chromaOn || maskOn;

      const oscAmp = layer.oscillateAmp || 0;
      const oscFreq = layer.oscillateFreq || 2;
      const oscY = oscAmp > 0 ? Math.sin(globalTime * Math.PI * 2 * oscFreq) * oscAmp : 0;

      const swAmp = layer.swingAmp || 0;
      const swFreq = layer.swingFreq || 1.5;
      const swRot = swAmp > 0 ? Math.sin(globalTime * Math.PI * 2 * swFreq) * swAmp : 0;

      const drawLayerInto = (targetCtx) => {
        targetCtx.save();
        if (trans.wipe) {
          const p = trans.wipe.progress;
          targetCtx.beginPath();
          if (trans.wipe.dir === "right") {
            const x0 = trans.wipe.isOut ? W * (1 - p) - W / 2 : -W / 2;
            const w = W * p;
            targetCtx.rect(x0, -H / 2, w, H);
          } else {
            const x0 = trans.wipe.isOut ? -W / 2 : W * (1 - p) - W / 2;
            const w = W * p;
            targetCtx.rect(x0, -H / 2, w, H);
          }
          targetCtx.clip();
        }

        targetCtx.translate(trans.dx, trans.dy + oscY);
        targetCtx.rotate(((trans.rot + swRot) * Math.PI) / 180);
        targetCtx.scale(trans.scale, trans.scale);

        applyLayerWorldTransform(targetCtx, layer, project, globalTime);

        targetCtx.globalAlpha = finalAlpha;
        targetCtx.globalCompositeOperation = layer.blendMode || "source-over";
        targetCtx.filter = buildFilterString(layer, props.blur);

        if ((layer.shadowBlur || 0) > 0) {
          targetCtx.shadowBlur = layer.shadowBlur;
          targetCtx.shadowColor = layer.shadowColor || "#e11d48";
        }

        const glowPasses = Math.max(1, Math.min(5, layer.glowIntensity || 1));
        for (let gp = 0; gp < glowPasses; gp++) {
          renderLayerContent(targetCtx, layer, mediaCache, globalTime - layer.start);
        }

        // Color Wheels & Temp/Tint grading
        const temp = layer.temp || 0;
        const tint = layer.tint || 0;
        if (temp !== 0 || tint !== 0) {
          targetCtx.save();
          targetCtx.globalCompositeOperation = "overlay";
          if (temp > 0) targetCtx.fillStyle = `rgba(255, 165, 60, ${clamp(temp / 200, 0, 0.45)})`;
          else if (temp < 0) targetCtx.fillStyle = `rgba(60, 170, 255, ${clamp(-temp / 200, 0, 0.45)})`;
          if (temp !== 0) targetCtx.fillRect(-W / 2, -H / 2, W, H);
          if (tint > 0) targetCtx.fillStyle = `rgba(235, 70, 210, ${clamp(tint / 220, 0, 0.4)})`;
          else if (tint < 0) targetCtx.fillStyle = `rgba(70, 235, 130, ${clamp(-tint / 220, 0, 0.4)})`;
          if (tint !== 0) targetCtx.fillRect(-W / 2, -H / 2, W, H);
          targetCtx.restore();
        }
        const wheels = [layer.wheelShadow, layer.wheelMid, layer.wheelHigh];
        wheels.forEach((wh, wi) => {
          if (wh && wh.toLowerCase() !== "#808080") {
            targetCtx.save();
            targetCtx.globalCompositeOperation = wi === 0 ? "multiply" : wi === 2 ? "screen" : "soft-light";
            targetCtx.globalAlpha = 0.28;
            targetCtx.fillStyle = wh;
            targetCtx.fillRect(-W / 2, -H / 2, W, H);
            targetCtx.restore();
          }
        });

        targetCtx.restore();
      };

      if (!needsOffscreen) {
        drawLayerInto(ctx);
      } else {
        const { fxCanvas: buf, fxCtx: bCtx } = getFxBuffer(W, H);
        bCtx.save();
        bCtx.translate(W / 2, H / 2);
        drawLayerInto(bCtx);
        bCtx.restore();

        if (chromaOn) {
          applyChromaKey(bCtx, W, H, layer.chromaColor || "#00ff00", layer.chromaSim ?? 35, layer.chromaSmooth ?? 12);
        }

        if (maskOn && layer.gradeMaskOnly) {
          ctx.save();
          applyLayerWorldTransform(ctx, layer, project, globalTime);
          ctx.globalAlpha = finalAlpha;
          renderLayerContent(ctx, layer, mediaCache, globalTime - layer.start);
          ctx.restore();
          applyShapeMask(bCtx, W, H, layer);
        } else if (maskOn) {
          applyShapeMask(bCtx, W, H, layer);
        }

        ctx.save();
        ctx.translate(-W / 2, -H / 2);

        if (waveAmp > 0) {
          const stripH = 16;
          for (let y = 0; y < H; y += stripH) {
            const wx = Math.sin(y * 0.025 + globalTime * 6) * waveAmp;
            ctx.drawImage(buf, 0, y, W, stripH, wx, y, W, stripH);
          }
        } else if (pixelate > 1) {
          const sw = Math.max(4, Math.floor(W / pixelate));
          const sh = Math.max(4, Math.floor(H / pixelate));
          const { fxCanvas: pBuf, fxCtx: pCtx } = getFxBuffer(sw, sh);
          pCtx.drawImage(buf, 0, 0, sw, sh);
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(pBuf, 0, 0, W, H);
          ctx.imageSmoothingEnabled = true;
        } else {
          ctx.drawImage(buf, 0, 0);
        }

        if (dirBlur > 0) {
          ctx.save();
          ctx.globalAlpha = 0.22;
          for (let b = 1; b <= 4; b++) {
            const off = (dirBlur * b) / 4;
            ctx.drawImage(buf, off, 0);
            ctx.drawImage(buf, -off, 0);
          }
          ctx.restore();
        }

        if (radialBlur > 0) {
          ctx.save();
          ctx.globalAlpha = 0.16;
          for (let rb = 1; rb <= 5; rb++) {
            const sc = 1 + (radialBlur * 0.004 * rb);
            const dw = W * sc;
            const dh = H * sc;
            ctx.drawImage(buf, (W - dw) / 2, (H - dh) / 2, dw, dh);
          }
          ctx.restore();
        }

        if (scanlines > 0) {
          ctx.save();
          ctx.fillStyle = `rgba(0,0,0,${clamp(scanlines / 100, 0, 0.85)})`;
          for (let y = 0; y < H; y += 6) {
            ctx.fillRect(0, y, W, 2);
          }
          ctx.restore();
        }

        if (rgbSplit > 0 || glitchAmt > 0) {
          const shift = rgbSplit + (glitchAmt * 0.25) * Math.sin(globalTime * 47.3);
          ctx.globalCompositeOperation = "screen";
          ctx.globalAlpha = 0.45;
          ctx.drawImage(buf, shift, 0);
          ctx.drawImage(buf, -shift, 0);
        }

        if (glitchAmt > 0) {
          const slices = Math.max(2, Math.floor(glitchAmt / 12));
          for (let s = 0; s < slices; s++) {
            const sy = Math.abs(Math.sin(globalTime * 31.7 + s * 7.3)) * H;
            const sh = 12 + Math.abs(Math.cos(globalTime * 19.1 + s)) * 45;
            const dx = Math.sin(globalTime * 61.3 + s * 13) * (glitchAmt * 1.1);
            ctx.drawImage(buf, 0, sy, W, sh, dx, sy, W, sh);
          }
        }
        ctx.restore();
      }

      if (layer.overlayFx && layer.overlayFx !== "none") {
        drawOverlayFx(ctx, W, H, layer.overlayFx, layer.overlayInt, globalTime);
      }
    }

    // Composition-wide Vignette & Film Grain
    if (maxVignette > 0) {
      ctx.save();
      ctx.translate(-W / 2, -H / 2);
      const rad = Math.max(W, H) * 0.72;
      const grad = ctx.createRadialGradient(W / 2, H / 2, rad * 0.25, W / 2, H / 2, rad);
      grad.addColorStop(0, "rgba(0,0,0,0)");
      grad.addColorStop(1, `rgba(0,0,0,${clamp(maxVignette / 100, 0, 0.95)})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }

    if (maxGrain > 0) {
      ctx.save();
      ctx.translate(-W / 2, -H / 2);
      const count = Math.floor((maxGrain / 100) * 1800);
      const seed = Math.floor(globalTime * (project.fps || 24)) + 1;
      for (let g = 0; g < count; g++) {
        const rx = Math.abs(Math.sin(seed * 12.9898 + g * 78.233) * 43758.5453) % 1;
        const ry = Math.abs(Math.cos(seed * 93.989 + g * 41.123) * 23421.631) % 1;
        ctx.fillStyle = g % 2 === 0 ? "rgba(255,255,255,0.14)" : "rgba(0,0,0,0.18)";
        ctx.fillRect(rx * W, ry * H, 2, 2);
      }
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
