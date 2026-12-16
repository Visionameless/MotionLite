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
