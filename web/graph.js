// Interactive Alight Motion-Style Cubic-Bezier Graph Editor

window.BezierGraphEditor = (() => {
  const PAD = 32;
  let canvas = null;
  let ctx = null;
  let bezier = [0.42, 0, 0.58, 1];
  let dragging = null; // 1 or 2
  let onChangeCb = null;

  function init(canvasEl, onChange) {
    canvas = canvasEl;
    ctx = canvas.getContext("2d");
    onChangeCb = onChange;

    canvas.addEventListener("mousedown", onDown);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    draw();
  }

  function setBezier(bz) {
    bezier = bz ? [...bz] : [0.42, 0, 0.58, 1];
    draw();
  }

  function toCanvas(nx, ny) {
    const w = canvas.width - PAD * 2;
    const h = canvas.height - PAD * 2;
    return {
      cx: PAD + nx * w,
      cy: canvas.height - PAD - ny * h,
    };
  }

  function toNorm(cx, cy) {
    const w = canvas.width - PAD * 2;
    const h = canvas.height - PAD * 2;
    return {
      nx: Math.max(0, Math.min(1, (cx - PAD) / w)),
      ny: Math.max(-0.6, Math.min(1.6, (canvas.height - PAD - cy) / h)),
    };
  }

  function onDown(e) {
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const p1 = toCanvas(bezier[0], bezier[1]);
    const p2 = toCanvas(bezier[2], bezier[3]);
    const d1 = Math.hypot(mx - p1.cx, my - p1.cy);
    const d2 = Math.hypot(mx - p2.cx, my - p2.cy);
    if (d1 < 14) dragging = 1;
    else if (d2 < 14) dragging = 2;
  }

  function onMove(e) {
    if (!dragging || !canvas) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const { nx, ny } = toNorm(mx, my);
    if (dragging === 1) {
      bezier[0] = Number(nx.toFixed(2));
      bezier[1] = Number(ny.toFixed(2));
    } else {
      bezier[2] = Number(nx.toFixed(2));
      bezier[3] = Number(ny.toFixed(2));
    }
    draw();
    if (onChangeCb) onChangeCb([...bezier]);
  }

  function onUp() {
    dragging = null;
  }

  function draw() {
    if (!ctx) return;
    const W = canvas.width;
    const H = canvas.height;
    const boxW = W - PAD * 2;
    const boxH = H - PAD * 2;

    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "#0b0b0f";
    ctx.fillRect(0, 0, W, H);

    // Grid
    ctx.strokeStyle = "#1c1c24";
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const gx = PAD + (boxW * i) / 4;
      const gy = PAD + (boxH * i) / 4;
      ctx.beginPath();
      ctx.moveTo(gx, PAD);
      ctx.lineTo(gx, H - PAD);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(PAD, gy);
      ctx.lineTo(W - PAD, gy);
      ctx.stroke();
    }

    // Diagonal linear ref
    ctx.strokeStyle = "#2b2b36";
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(PAD, H - PAD);
    ctx.lineTo(W - PAD, PAD);
    ctx.stroke();
    ctx.setLineDash([]);

    const p0 = toCanvas(0, 0);
    const p1 = toCanvas(bezier[0], bezier[1]);
    const p2 = toCanvas(bezier[2], bezier[3]);
    const p3 = toCanvas(1, 1);

    // Handle arms
    ctx.strokeStyle = "#64748b";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(p0.cx, p0.cy);
    ctx.lineTo(p1.cx, p1.cy);
    ctx.moveTo(p3.cx, p3.cy);
    ctx.lineTo(p2.cx, p2.cy);
    ctx.stroke();

    // Curve
    ctx.strokeStyle = "#e11d48";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(p0.cx, p0.cy);
    for (let i = 1; i <= 60; i++) {
      const u = i / 60;
      const y = window.MotionEngine.evalCubicBezier(u, bezier[0], bezier[1], bezier[2], bezier[3]);
      const pt = toCanvas(u, y);
      ctx.lineTo(pt.cx, pt.cy);
    }
    ctx.stroke();

    // Endpoints
    ctx.fillStyle = "#f8fafc";
    [p0, p3].forEach((pt) => {
      ctx.beginPath();
      ctx.arc(pt.cx, pt.cy, 4, 0, Math.PI * 2);
      ctx.fill();
    });

    // Control handles
    [
      { pt: p1, color: "#fbbf24" },
      { pt: p2, color: "#38bdf8" },
    ].forEach(({ pt, color }) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(pt.cx, pt.cy, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#000";
      ctx.lineWidth = 1.5;
      ctx.stroke();
    });
  }

  return { init, setBezier, draw };
})();

window.LightroomWheel = (() => {
  function hslToHex(h, s, l) {
    s /= 100;
    l /= 100;
    const a = s * Math.min(l, 1 - l);
    const f = (n) => {
      const k = (n + h / 30) % 12;
      const c = l - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
      return Math.round(255 * c).toString(16).padStart(2, "0");
    };
    return `#${f(0)}${f(8)}${f(4)}`;
  }

  function hexToHsl(hex) {
    const clean = (hex || "#808080").replace("#", "");
    const r = parseInt(clean.slice(0, 2), 16) / 255;
    const g = parseInt(clean.slice(2, 4), 16) / 255;
    const b = parseInt(clean.slice(4, 6), 16) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h = 0, s = 0;
    const l = (max + min) / 2;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
    }
    return { h, s: s * 100, l: l * 100 };
  }

  function create(canvas, onChange) {
    const ctx = canvas.getContext("2d");
    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    const rad = cx - 3;
    let currentHex = "#808080";
    let dragging = false;

    // Pre-render wheel image once
    const bg = document.createElement("canvas");
    bg.width = canvas.width;
    bg.height = canvas.height;
    const bCtx = bg.getContext("2d");
    for (let a = 0; a < 360; a += 2) {
      const start = ((a - 1) * Math.PI) / 180;
      const end = ((a + 2) * Math.PI) / 180;
      const grad = bCtx.createRadialGradient(cx, cy, 0, cx, cy, rad);
      grad.addColorStop(0, "#808080");
      grad.addColorStop(1, `hsl(${a}, 90%, 55%)`);
      bCtx.fillStyle = grad;
      bCtx.beginPath();
      bCtx.moveTo(cx, cy);
      bCtx.arc(cx, cy, rad, start, end);
      bCtx.closePath();
      bCtx.fill();
    }

    function draw() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bg, 0, 0);
      const { h, s } = hexToHsl(currentHex);
      const dist = (s / 100) * rad;
      const ang = (h * Math.PI) / 180;
      const px = cx + Math.cos(ang) * dist;
      const py = cy + Math.sin(ang) * dist;
      ctx.fillStyle = "#ffffff";
      ctx.strokeStyle = "#000000";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(px, py, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    function pick(e) {
      const rect = canvas.getBoundingClientRect();
      const dx = e.clientX - rect.left - cx;
      const dy = e.clientY - rect.top - cy;
      const dist = Math.min(rad, Math.hypot(dx, dy));
      let deg = (Math.atan2(dy, dx) * 180) / Math.PI;
      if (deg < 0) deg += 360;
      const sat = (dist / rad) * 100;
      currentHex = sat < 6 ? "#808080" : hslToHex(deg, sat, 55);
      draw();
      if (onChange) onChange(currentHex);
    }

    canvas.addEventListener("mousedown", (e) => {
      dragging = true;
      pick(e);
    });
    window.addEventListener("mousemove", (e) => {
      if (dragging) pick(e);
    });
    window.addEventListener("mouseup", () => {
      dragging = false;
    });
    canvas.addEventListener("dblclick", () => {
      currentHex = "#808080";
      draw();
      if (onChange) onChange(currentHex);
    });

    draw();
    return {
      setHex(hex) {
        currentHex = hex || "#808080";
        draw();
      },
    };
  }

  return { create };
})();
