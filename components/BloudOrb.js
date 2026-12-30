const MOODS = Object.freeze({
  calm: [47, 102, 246],
  happy: [0, 190, 170],
  dizzy: [0, 200, 230],
  angry: [232, 62, 62],
  sad: [92, 84, 170],
  surprised: [155, 80, 240],
  thinking: [240, 150, 30],
  sleeping: [40, 60, 120],
});

const POINT_COUNT = 1400;
const SPHERE_POINTS = Array.from({ length: POINT_COUNT }, (_, index) => {
  const vertical = 1 - (2 * (index + 0.5)) / POINT_COUNT;
  const ring = Math.sqrt(1 - vertical * vertical);
  const angle = index * 2.39996;
  return { x: Math.cos(angle) * ring, y: vertical, z: Math.sin(angle) * ring };
});

function colorString(color) {
  return `rgb(${color.map((channel) => Math.round(channel)).join(",")})`;
}

export function mountBloudOrb(canvas, { speaking = false } = {}) {
  const context = canvas?.getContext?.("2d");
  if (!canvas || !context) return () => {};

  const reducedMotion = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
  const palette = [...MOODS.calm];
  let width = 0;
  let height = 0;
  let radius = 0;
  let pointer = null;
  let mood = speaking ? "happy" : "calm";
  let moodUntil = 0;
  let frameId = 0;
  let holdTimer = 0;
  let disposed = false;

  const resize = () => {
    const bounds = canvas.getBoundingClientRect();
    const ratio = Math.min(globalThis.devicePixelRatio || 1, 1.75);
    width = Math.max(1, bounds.width);
    height = Math.max(1, bounds.height);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    // Keep a generous safe margin for the glow and rotating rings, even on narrow screens.
    radius = Math.min(width, height) * 0.27;
  };

  const setMood = (nextMood, duration = 2200) => {
    mood = nextMood;
    moodUntil = performance.now() + duration;
  };

  const onPointerDown = (event) => {
    if (pointer) return;
    canvas.setPointerCapture?.(event.pointerId);
    pointer = { id: event.pointerId, startX: event.clientX, startY: event.clientY, moved: false, pet: false };
    holdTimer = globalThis.setTimeout(() => {
      if (!pointer?.moved) {
        pointer.pet = true;
        setMood("happy", 2800);
      }
    }, 520);
  };

  const onPointerMove = (event) => {
    if (!pointer || pointer.id !== event.pointerId) return;
    if (Math.hypot(event.clientX - pointer.startX, event.clientY - pointer.startY) > 8) {
      pointer.moved = true;
      globalThis.clearTimeout(holdTimer);
    }
  };

  const onPointerUp = (event) => {
    if (!pointer || pointer.id !== event.pointerId) return;
    globalThis.clearTimeout(holdTimer);
    if (!pointer.moved && !pointer.pet) setMood("surprised", 900);
    pointer = null;
  };

  const onPointerCancel = () => {
    globalThis.clearTimeout(holdTimer);
    pointer = null;
  };

  const drawRing = (time, spin, tilt, scale, count) => {
    const activeColor = colorString(palette);
    for (let index = 0; index < count; index += 1) {
      const angle = (index / count) * Math.PI * 2 + time / spin;
      const orbitX = Math.cos(angle) * radius * scale;
      const orbitY = Math.sin(angle) * radius * scale * 0.22;
      const rotatedX = orbitX * Math.cos(tilt) - orbitY * Math.sin(tilt);
      const rotatedY = orbitX * Math.sin(tilt) + orbitY * Math.cos(tilt);
      context.globalAlpha = 0.14 + ((Math.sin(angle) + 1) * 0.2);
      context.fillStyle = activeColor;
      context.beginPath();
      context.arc(rotatedX, rotatedY, Math.max(0.7, radius * 0.009), 0, Math.PI * 2);
      context.fill();
    }
  };

  const drawFace = (time) => {
    const blink = time % 3600 < 110 || mood === "sleeping";
    const eyeWidth = radius * 0.09;
    const eyeHeight = blink ? radius * 0.025 : radius * (mood === "surprised" ? 0.2 : 0.16);
    context.save();
    context.fillStyle = "#f4fcff";
    context.shadowColor = "#a9e9ff";
    context.shadowBlur = radius * 0.14;
    for (const side of [-1, 1]) {
      const eyeX = side * radius * 0.25;
      const eyeY = Math.sin(time / 900 + side) * radius * 0.015;
      if (mood === "dizzy") {
        context.strokeStyle = "#effbff";
        context.lineWidth = Math.max(1.5, radius * 0.025);
        context.beginPath();
        for (let step = 0; step < 12; step += 0.3) {
          const spiralRadius = step * radius * 0.004;
          context.lineTo(eyeX + Math.cos(step + time / 120) * spiralRadius, eyeY + Math.sin(step + time / 120) * spiralRadius);
        }
        context.stroke();
      } else {
        context.beginPath();
        context.ellipse(eyeX, eyeY, eyeWidth, eyeHeight, mood === "angry" ? -side * 0.18 : 0, 0, Math.PI * 2);
        context.fill();
      }
    }
    context.restore();
  };

  const draw = (time) => {
    if (disposed) return;
    if (time > moodUntil) mood = speaking ? "happy" : "calm";
    const color = MOODS[mood] ?? MOODS.calm;
    for (let channel = 0; channel < 3; channel += 1) palette[channel] += (color[channel] - palette[channel]) * 0.075;

    // The mascot is anchored at the center; pointer gestures change its expression, never its position.
    const pulse = reducedMotion ? 0 : Math.sin(time / 900) * 0.003;
    const orbX = width / 2;
    const orbY = height / 2;
    const activeColor = colorString(palette);
    context.clearRect(0, 0, width, height);
    context.save();
    context.translate(orbX, orbY);

    const glow = context.createRadialGradient(0, 0, radius * 0.12, 0, 0, radius * 1.5);
    glow.addColorStop(0, `rgba(${palette.map(Math.round).join(",")},.18)`);
    glow.addColorStop(0.55, `rgba(${palette.map(Math.round).join(",")},.08)`);
    glow.addColorStop(1, `rgba(${palette.map(Math.round).join(",")},0)`);
    context.fillStyle = glow;
    context.beginPath();
    context.arc(0, 0, radius * 1.5, 0, Math.PI * 2);
    context.fill();

    context.globalCompositeOperation = "lighter";
    context.lineCap = "round";
    drawRing(reducedMotion ? 0 : time, 7200, 0.58, 1.28, 70);
    drawRing(reducedMotion ? 0 : time, -8200, -0.55, 1.43, 70);
    context.globalCompositeOperation = "source-over";

    for (let index = 0; index < SPHERE_POINTS.length; index += 1) {
      const point = SPHERE_POINTS[index];
      const rotation = reducedMotion ? 0 : time / 18000;
      const rotatedX = point.x * Math.cos(rotation) - point.z * Math.sin(rotation);
      const rotatedZ = point.x * Math.sin(rotation) + point.z * Math.cos(rotation);
      const distortion = 1 + pulse * Math.sin(point.y * 5 + time / 450 + rotatedX * 3);
      const pointX = rotatedX * radius * distortion;
      const pointY = point.y * radius * distortion;
      const depth = 0.32 + ((rotatedZ + 1) * 0.34);
      context.globalAlpha = depth;
      context.fillStyle = rotatedZ > 0.58
        ? colorString(palette.map((channel) => channel + (255 - channel) * 0.34))
        : activeColor;
      context.beginPath();
      context.arc(pointX, pointY, 0.7 + depth * Math.min(1.25, radius / 105), 0, Math.PI * 2);
      context.fill();
    }
    context.globalAlpha = 1;
    drawFace(time);
    context.restore();

    if (!reducedMotion && !globalThis.document?.hidden) frameId = globalThis.requestAnimationFrame(draw);
  };

  const onVisibilityChange = () => {
    if (globalThis.document?.hidden) {
      globalThis.cancelAnimationFrame?.(frameId);
      frameId = 0;
      return;
    }
    resize();
    if (!frameId) frameId = globalThis.requestAnimationFrame(draw);
  };

  resize();
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerCancel);
  globalThis.addEventListener?.("resize", resize);
  globalThis.document?.addEventListener?.("visibilitychange", onVisibilityChange);
  if (!globalThis.document?.hidden) frameId = globalThis.requestAnimationFrame(draw);

  return () => {
    disposed = true;
    globalThis.cancelAnimationFrame?.(frameId);
    globalThis.clearTimeout(holdTimer);
    globalThis.removeEventListener?.("resize", resize);
    globalThis.document?.removeEventListener?.("visibilitychange", onVisibilityChange);
    canvas.removeEventListener("pointerdown", onPointerDown);
    canvas.removeEventListener("pointermove", onPointerMove);
    canvas.removeEventListener("pointerup", onPointerUp);
    canvas.removeEventListener("pointercancel", onPointerCancel);
  };
}
