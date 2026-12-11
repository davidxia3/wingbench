(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const $$ = selector => [...document.querySelectorAll(selector)];
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const stage = $('#wing-stage'), canvas = $('#wing-canvas');

  function initTrace(trace) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    const { frames, faces, lines } = trace;
    const bounds = frames.reduce((out, frame) => {
      for (const vertex of frame.vertices) vertex.forEach((value, k) => {
        out.min[k] = Math.min(out.min[k], value); out.max[k] = Math.max(out.max[k], value);
      });
      return out;
    }, { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] });
    const center = bounds.min.map((value, k) => (value + bounds.max[k]) / 2);
    const scale = Math.max(...bounds.max.map((value, k) => value - bounds.min[k]));
    // One coordinate frame and scale for the whole episode. Per-wing fitting
    // would hide or exaggerate the actual geometry changes.
    const shapes = frames.map(frame => frame.vertices.map(vertex => vertex.map((value, k) => (value - center[k]) / scale)));
    let index = 0, vertices = shapes[0], transition = null, hold = 0;
    let paused = reducedMotion.matches, visible = true, dirty = true, dragging = false;
    let width = 0, height = 0, yaw = -1.05, elevation = .78, view = 'surface';
    let camera, pointer = { x: 0, y: 0 }, last = performance.now(), drawn = 0;
    const HOLD_MS = 6500, MORPH_MS = 1250;
    const statusLabels = { valid: 'Valid score', mesh: 'Mesh rejected', timeout: 'Solver timeout' };

    frames.forEach((frame, i) => {
      const button = document.createElement('button');
      button.type = 'button'; button.dataset.query = String(i); button.dataset.status = frame.status;
      button.setAttribute('aria-label', `Query ${frame.query}: ${frame.title}. ${statusLabels[frame.status]}${frame.ld === null ? '' : `, L/D ${frame.ld.toFixed(2)}`}.`);
      const number = document.createElement('span'); number.textContent = `Q${frame.query}`;
      const dot = document.createElement('i'); dot.setAttribute('aria-hidden', 'true');
      button.append(number, dot);
      button.addEventListener('click', () => { paused = true; select(i, true); motionLabel(); });
      $('#trace-queries').append(button);
    });
    const queryButtons = $$('#trace-queries button');

    function updateText() {
      const frame = frames[index];
      $('#trace-query').textContent = `Query ${String(frame.query).padStart(2, '0')} / ${String(frames.length).padStart(2, '0')}`;
      $('#trace-title').textContent = frame.title;
      $('#trace-quote').textContent = `“${frame.quote}”`;
      queryButtons.forEach((button, i) => {
        button.setAttribute('aria-pressed', String(i === index));
        button.style.setProperty('--step-progress', i < index ? 1 : 0);
      });
      updateFeedback();
    }

    function updateFeedback() {
      const frame = frames[index], moving = Boolean(transition);
      $('#trace-feedback').dataset.status = moving ? 'transition' : frame.status;
      $('#trace-result').textContent = moving ? '—' : frame.ld === null ? statusLabels[frame.status] : `L/D ${frame.ld.toFixed(2)}`;
      $('#trace-result-detail').textContent = moving ? 'Between recorded proposals' : frame.ld === null ? 'No complete score' : 'All three conditions accepted';
      $('#wing-sweep').textContent = moving ? '—' : `${frame.sweep.toFixed(1)}°`;
      $('#wing-thickness').textContent = moving ? '—' : `${(frame.rootThickness * 100).toFixed(2)}%`;
      $('#wing-thickness').title = 'Root thickness as a percentage of root chord';
      $('#trace-model-label').textContent = moving ? `Morphing to Q${frame.query}` : `Proposed wing · Q${frame.query}`;
      stage.classList.toggle('is-morphing', moving);
      canvas.setAttribute('aria-label', moving
        ? `Visual interpolation toward the recorded proposal at query ${frame.query}; intermediate shapes were not evaluated.`
        : `Agent episode ${trace.episode}, query ${frame.query}: ${frame.title}. ${statusLabels[frame.status]}${frame.ld === null ? ', no complete score' : `, L/D ${frame.ld.toFixed(2)}`}. Sweep ${frame.sweep.toFixed(1)} degrees, root thickness ${(frame.rootThickness * 100).toFixed(2)} percent of chord. Drag or use arrow keys to rotate.`);
    }

    function select(next, manual = false) {
      if (next === index && !transition) return;
      index = next; hold = 0;
      if (reducedMotion.matches) { vertices = shapes[index]; transition = null; }
      else transition = { from: vertices.map(vertex => vertex.slice()), to: shapes[index], elapsed: 0, manual };
      updateText(); dirty = true;
    }

    function motionLabel() {
      const ended = index === frames.length - 1 && !transition && hold >= HOLD_MS;
      const label = paused ? ended ? 'Replay' : 'Play' : 'Pause';
      const button = $('#toggle-motion'); button.disabled = false;
      button.setAttribute('aria-label', `${label} agent episode`);
      button.querySelector('span').textContent = label;
      button.querySelector('svg').innerHTML = paused
        ? '<path d="m7 4 9 6-9 6Z" fill="currentColor"/>'
        : '<path d="M7 5v10M13 5v10" stroke="currentColor" stroke-width="2"/>';
      $('#trace-decision').setAttribute('aria-live', paused ? 'polite' : 'off');
    }

    function fitCamera() {
      const ca = Math.cos(yaw), sa = Math.sin(yaw), ce = Math.cos(elevation), se = Math.sin(elevation);
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const shape of shapes) for (const [x, y, z] of shape) {
        const xx = x * ca - y * sa, yy = (x * sa + y * ca) * se - z * ce;
        minX = Math.min(minX, xx); maxX = Math.max(maxX, xx);
        minY = Math.min(minY, yy); maxY = Math.max(maxY, yy);
      }
      camera = { ca, sa, ce, se, x: (minX + maxX) / 2, y: (minY + maxY) / 2,
        factor: Math.min(width * .86 / (maxX - minX), height * .73 / (maxY - minY)) };
      dirty = true;
    }

    function resize() {
      const rect = canvas.getBoundingClientRect(); width = rect.width; height = rect.height;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0); fitCamera();
    }

    function draw() {
      if (!width || !height) return;
      ctx.clearRect(0, 0, width, height);
      const { ca, sa, ce, se, factor, x: midX, y: midY } = camera;
      const points = vertices.map(([x, y, z]) => {
        const xx = x * ca - y * sa, yy = x * sa + y * ca;
        return [(xx - midX) * factor + width * .5, (yy * se - z * ce - midY) * factor + height * .53, yy * ce + z * se];
      });
      const ordered = faces.map((face, i) => ({ face, i, z: face.reduce((sum, k) => sum + points[k][2], 0) / face.length })).sort((a, b) => a.z - b.z);
      ctx.lineJoin = 'round'; ctx.lineWidth = .4;
      for (const { face, i } of ordered) {
        const a = vertices[face[0]], b = vertices[face[1]], c = vertices[face[2]];
        const u = b.map((value, k) => value - a[k]), v = c.map((value, k) => value - a[k]);
        const nx = u[1] * v[2] - u[2] * v[1], ny = u[2] * v[0] - u[0] * v[2], nz = u[0] * v[1] - u[1] * v[0];
        const length = Math.hypot(nx, ny, nz) || 1;
        const light = Math.max(0, Math.min(1, .35 + .53 * Math.abs(nz / length) + .15 * nx / length - .10 * ny / length));
        ctx.beginPath(); face.forEach((k, j) => { const p = points[k]; if (j === 0) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]); }); ctx.closePath();
        ctx.fillStyle = view === 'wireframe' ? '#102b3e' : i < faces.length / 2
          ? `rgb(${Math.round(80 + light * 90)},${Math.round(130 + light * 88)},${Math.round(158 + light * 78)})`
          : `rgb(${Math.round(48 + light * 65)},${Math.round(91 + light * 75)},${Math.round(122 + light * 73)})`;
        ctx.fill();
        if (view === 'surface') { ctx.strokeStyle = 'rgba(23,68,95,.17)'; ctx.stroke(); }
      }
      if (view === 'wireframe') {
        ctx.strokeStyle = 'rgba(138,223,211,.72)'; ctx.lineWidth = .7;
        for (const line of lines) {
          ctx.beginPath(); line.forEach((k, j) => { const p = points[k]; if (j === 0) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]); }); ctx.stroke();
        }
      }
      stage.classList.add('canvas-ready'); dirty = false;
    }

    function tick(now) {
      const delta = Math.min(now - last, 80); last = now;
      if (visible && !document.hidden) {
        if (transition && (!paused || transition.manual)) {
          transition.elapsed += delta;
          const t = Math.min(transition.elapsed / MORPH_MS, 1), eased = t * t * (3 - 2 * t);
          vertices = transition.from.map((vertex, i) => vertex.map((value, k) => value + (transition.to[i][k] - value) * eased));
          if (t >= 1) { vertices = shapes[index]; transition = null; updateFeedback(); }
          dirty = true;
        } else if (!transition && !paused && !dragging) {
          hold += delta;
          queryButtons[index].style.setProperty('--step-progress', Math.min(hold / HOLD_MS, 1));
          if (hold >= HOLD_MS) {
            if (index < frames.length - 1) select(index + 1);
            else { paused = true; motionLabel(); }
          }
        }
        if (dirty && now - drawn > 32) { draw(); drawn = now; }
      }
      requestAnimationFrame(tick);
    }

    $('#toggle-motion').addEventListener('click', () => {
      if (paused && index === frames.length - 1 && !transition && hold >= HOLD_MS) {
        // A replay starts at the actual first shape, not a fabricated Q8→Q1 step.
        index = 0; vertices = shapes[0]; hold = 0; updateText(); dirty = true;
      }
      paused = !paused; motionLabel();
    });
    reducedMotion.addEventListener('change', event => {
      if (event.matches) { paused = true; vertices = shapes[index]; transition = null; dirty = true; updateFeedback(); }
      motionLabel();
    });
    $$('[data-view]').forEach(button => {
      button.disabled = false;
      button.addEventListener('click', () => {
        view = button.dataset.view;
        $$('[data-view]').forEach(other => other.setAttribute('aria-pressed', String(other === button))); dirty = true;
      });
    });
    canvas.addEventListener('pointerdown', event => {
      paused = true; dragging = true; pointer = { x: event.clientX, y: event.clientY };
      if (transition) { vertices = shapes[index]; transition = null; updateFeedback(); dirty = true; }
      canvas.setPointerCapture(event.pointerId); canvas.classList.add('dragging'); motionLabel();
    });
    canvas.addEventListener('pointermove', event => {
      if (!dragging) return;
      yaw += (event.clientX - pointer.x) * .007;
      elevation = Math.max(-.45, Math.min(1.25, elevation + (event.clientY - pointer.y) * .006));
      pointer = { x: event.clientX, y: event.clientY }; fitCamera();
    });
    const endDrag = () => { dragging = false; canvas.classList.remove('dragging'); };
    canvas.addEventListener('pointerup', endDrag); canvas.addEventListener('pointercancel', endDrag);
    canvas.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault(); paused = true; motionLabel();
      if (event.key === 'ArrowLeft') yaw -= .1;
      if (event.key === 'ArrowRight') yaw += .1;
      if (event.key === 'ArrowUp') elevation = Math.min(1.25, elevation + .1);
      if (event.key === 'ArrowDown') elevation = Math.max(-.45, elevation - .1);
      fitCamera();
    });
    new ResizeObserver(resize).observe(canvas);
    new IntersectionObserver(entries => { visible = entries[0].isIntersecting; if (visible) dirty = true; }, { rootMargin: '30px' }).observe(stage);
    updateText(); resize(); motionLabel(); draw(); requestAnimationFrame(tick);
  }

  fetch('./assets/agent-trace.json').then(response => {
    if (!response.ok) throw new Error('Agent trace unavailable'); return response.json();
  }).then(initTrace).catch(() => {
    $('#toggle-motion').hidden = true;
    $$('[data-view]').forEach(button => button.disabled = true);
    $('#trace-display-note').textContent = 'Static first proposal. Open the source trace for the full record.';
  });
})();
