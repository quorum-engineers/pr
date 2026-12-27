// The design view's 3D window: draws the members, walls and floor plan with WebGL (no library, so the
// page keeps its strict script rules). Drag turns, two fingers or right-drag move, wheel or pinch zooms.
(function () {
  'use strict';
  const M = window.qprDesignModel;
  const VS = 'attribute vec3 p;attribute vec3 n;attribute vec4 c;uniform mat4 m;uniform vec3 e;varying vec4 v;void main(){gl_Position=m*vec4(p,1.);vec3 N=normalize(n);float l=.62+.26*abs(dot(N,normalize(vec3(.35,.5,.79))))+.12*max(0.,N.z);v=vec4(c.rgb*(length(n)<.1?1.:l),c.a);}';
  const FS = 'precision mediump float;varying vec4 v;void main(){gl_FragColor=vec4(v.rgb*v.a,v.a);}';
  const mul = (a, b) => { const o = new Float32Array(16); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { let t = 0; for (let k = 0; k < 4; k++) t += a[k * 4 + j] * b[i * 4 + k]; o[i * 4 + j] = t; } return o; };
  const norm = v => { const l = Math.hypot(...v) || 1; return v.map(x => x / l); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  // The sheet's y runs down the page, so it is turned over here to keep left and right the right way round.
  const W = p => [p[0], -p[1], p[2]];

  function create(host, opts) {
    const canvas = document.createElement('canvas'), over = document.createElement('div');
    canvas.className = 'gl'; canvas.tabIndex = 0; canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', '3D view of the structure. Arrow keys turn it, plus and minus zoom.');
    over.className = 'gl-labels'; host.append(canvas, over);
    const gl = canvas.getContext('webgl', { antialias: true, alpha: false, premultipliedAlpha: true });
    if (!gl) { host.textContent = 'This browser cannot show the 3D view.'; return null; }
    const sh = (t, s) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
    const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr); gl.useProgram(pr);
    const loc = { p: gl.getAttribLocation(pr, 'p'), n: gl.getAttribLocation(pr, 'n'), c: gl.getAttribLocation(pr, 'c'), m: gl.getUniformLocation(pr, 'm') };
    [loc.p, loc.n, loc.c].forEach(a => gl.enableVertexAttribArray(a));
    const sets = {};
    const put = (name, mode, data) => { const s = sets[name] = sets[name] || { buf: gl.createBuffer() }; s.mode = mode; s.count = data.length / 10; gl.bindBuffer(gl.ARRAY_BUFFER, s.buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW); };
    const cam = { yaw: -.75, pitch: .5, dist: 21000, at: [9500, -8500, 4200] };
    let shapes = [], labels = [], mvp = null, want = false, size = [1, 1];

    function setScene(sc) {
      // sc: { members: [{ m, colour, selected }], walls: [{ poly, z0, z1, colour }], lines: [{ pts: [x,y,x,y...], z, colour }] }
      const solid = [], edges = [], glass = [], wire = [];
      const v = (out, p, n, c) => out.push(p[0], p[1], p[2], n[0], n[1], n[2], c[0], c[1], c[2], c[3] === undefined ? 1 : c[3]);
      shapes = []; labels = [];
      for (const s of sc.members) {
        const tris = [];
        for (const raw of M.boxesOf(s.m)) {
          const b = raw.map(W);
          for (const f of M.FACES) {
            const n = norm(cross(b[f[1]].map((x, i) => x - b[f[0]][i]), b[f[3]].map((x, i) => x - b[f[0]][i])));
            for (const [i, j, k] of [[0, 1, 2], [0, 2, 3]]) { [i, j, k].forEach(q => v(s.faint ? glass : solid, b[f[q]], n, s.faint ? [...s.colour, .45] : s.colour)); tris.push([b[f[i]], b[f[j]], b[f[k]]]); }
          }
          if (s.m.kind !== 'joists') for (const [i, j] of M.EDGES) { v(edges, b[i], [0, 0, 0], s.colour.map(x => x * .45)); v(edges, b[j], [0, 0, 0], s.colour.map(x => x * .45)); }
        }
        shapes.push({ m: s.m, tris });
        if (s.label) { const q = s.m.path, a = W(q[0]), b = W(q[q.length - 1]), mid = q.length > 2 ? W(q[1]).map((x, i) => (x + W(q[2])[i]) / 2) : a.map((x, i) => (x + b[i]) / 2); labels.push({ at: mid, text: s.label, sel: s.selected, m: s.m }); }
      }
      for (const w of sc.walls) {
        const pts = w.poly.map(p => [p[0], -p[1]]), c = [...w.colour, w.alpha], cl = w.colour.map(x => x * .62);
        for (const t of M.triangulate(w.poly)) for (const i of t) v(glass, [pts[i][0], pts[i][1], w.z1], [0, 0, 1], c);
        pts.forEach((p, i) => {
          const q = pts[(i + 1) % pts.length], n = norm([q[1] - p[1], p[0] - q[0], 0]);
          [[p, w.z0], [q, w.z0], [q, w.z1], [p, w.z0], [q, w.z1], [p, w.z1]].forEach(([a, z]) => v(glass, [a[0], a[1], z], n, c));
          for (const z of [w.z0, w.z1]) { v(wire, [...p, z], [0, 0, 0], cl); v(wire, [...q, z], [0, 0, 0], cl); }
          v(wire, [...p, w.z0], [0, 0, 0], cl); v(wire, [...p, w.z1], [0, 0, 0], cl);
        });
      }
      for (const l of sc.lines) for (let i = 0; i < l.pts.length; i += 2) v(wire, [l.pts[i], -l.pts[i + 1], l.z], [0, 0, 0], l.colour);
      put('solid', gl.TRIANGLES, solid); put('edges', gl.LINES, edges); put('glass', gl.TRIANGLES, glass); put('wire', gl.LINES, wire);
      over.textContent = '';
      for (const l of labels) { l.el = document.createElement('button'); l.el.type = 'button'; l.el.className = 'lab' + (l.sel ? ' sel' : ''); l.el.textContent = l.text; l.el.tabIndex = -1; l.el.addEventListener('click', () => opts.onPick(l.m)); over.append(l.el); }
      draw();
    }
    const eye = () => { const c = Math.cos(cam.pitch); return [cam.at[0] + cam.dist * c * Math.sin(cam.yaw), cam.at[1] - cam.dist * c * Math.cos(cam.yaw), cam.at[2] + cam.dist * Math.sin(cam.pitch)]; };
    function axes() { const e = eye(), f = norm(cam.at.map((x, i) => x - e[i])), r = norm(cross(f, [0, 0, 1])), u = cross(r, f); return { e, f, r, u }; }
    const FOV = Math.tan(20 * Math.PI / 180);
    function draw() { if (!want) { want = true; requestAnimationFrame(paint); } }
    function paint() {
      want = false;
      const w = host.clientWidth, h = host.clientHeight, d = Math.min(2, window.devicePixelRatio || 1);
      if (!w || !h) return;
      if (canvas.width !== Math.round(w * d) || canvas.height !== Math.round(h * d)) { canvas.width = Math.round(w * d); canvas.height = Math.round(h * d); }
      size = [w, h];
      const { e, f, r, u } = axes(), near = Math.max(100, cam.dist * .05), far = cam.dist + 60000, asp = w / h;
      const V = new Float32Array([r[0], u[0], -f[0], 0, r[1], u[1], -f[1], 0, r[2], u[2], -f[2], 0, -dot(r, e), -dot(u, e), dot(f, e), 1]);
      const P = new Float32Array([1 / (FOV * asp), 0, 0, 0, 0, 1 / FOV, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0]);
      mvp = mul(P, V);
      gl.viewport(0, 0, canvas.width, canvas.height); gl.clearColor(.957, .965, .973, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.uniformMatrix4fv(loc.m, false, mvp);
      const go = (n, o) => { const s = sets[n]; if (!s || !s.count) return; gl.bindBuffer(gl.ARRAY_BUFFER, s.buf); gl.vertexAttribPointer(loc.p, 3, gl.FLOAT, false, 40, 0); gl.vertexAttribPointer(loc.n, 3, gl.FLOAT, false, 40, 12); gl.vertexAttribPointer(loc.c, 4, gl.FLOAT, false, 40, 24); if (o) o(); gl.drawArrays(s.mode, 0, s.count); };
      gl.disable(gl.BLEND); gl.depthMask(true); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1, 1); go('solid'); gl.disable(gl.POLYGON_OFFSET_FILL); go('edges'); go('wire');
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); go('glass'); gl.depthMask(true);
      place();
    }
    const toScreen = p => { const c = [0, 1, 2, 3].map(i => mvp[i] * p[0] + mvp[4 + i] * p[1] + mvp[8 + i] * p[2] + mvp[12 + i]); return c[3] <= 0 ? null : [(c[0] / c[3] + 1) / 2 * size[0], (1 - c[1] / c[3]) / 2 * size[1], c[3]]; };
    // Labels nearest the eye first; one that would cover another is left out.
    function place() {
      const taken = [];
      const list = labels.map(l => ({ l, s: toScreen(l.at) })).sort((a, b) => (b.l.sel ? 1 : 0) - (a.l.sel ? 1 : 0) || (a.s ? a.s[2] : 1e9) - (b.s ? b.s[2] : 1e9));
      for (const { l, s } of list) {
        const w = l.text.length * 7 + 14, box = s && [s[0] - w / 2, s[1] - 11, s[0] + w / 2, s[1] + 11];
        const ok = box && box[0] > 0 && box[1] > 0 && box[2] < size[0] && box[3] < size[1] && !taken.some(t => t[0] < box[2] && t[2] > box[0] && t[1] < box[3] && t[3] > box[1]);
        l.el.style.display = ok ? '' : 'none';
        if (ok) { taken.push(box); l.el.style.transform = 'translate(' + (s[0] - w / 2).toFixed(1) + 'px,' + (s[1] - 11).toFixed(1) + 'px)'; l.el.style.width = w + 'px'; }
      }
    }
    function pick(x, y) {
      const { e, f, r, u } = axes(), a = size[0] / size[1], sx = (2 * x / size[0] - 1) * FOV * a, sy = (1 - 2 * y / size[1]) * FOV;
      const d = norm([0, 1, 2].map(i => f[i] + r[i] * sx + u[i] * sy));
      let best = null;
      for (const s of shapes) for (const [p, q, t] of s.tris) {
        const e1 = q.map((k, i) => k - p[i]), e2 = t.map((k, i) => k - p[i]), h = cross(d, e2), det = dot(e1, h);
        if (Math.abs(det) < 1e-6) continue;
        const o = e.map((k, i) => k - p[i]), U = dot(o, h) / det; if (U < 0 || U > 1) continue;
        const g = cross(o, e1), V = dot(d, g) / det; if (V < 0 || U + V > 1) continue;
        const k = dot(e2, g) / det; if (k > 0 && (!best || k < best.k)) best = { k, m: s.m };
      }
      return best && best.m;
    }
    const zoom = k => { cam.dist = Math.max(1500, Math.min(60000, cam.dist * k)); draw(); };
    const pan = (dx, dy) => { const { r, u } = axes(), k = 2 * FOV * cam.dist / size[1]; cam.at = cam.at.map((x, i) => x - r[i] * dx * k + u[i] * dy * k); draw(); };
    const turn = (dx, dy) => { cam.yaw -= dx * .008; cam.pitch = Math.max(-.2, Math.min(1.5, cam.pitch + dy * .008)); draw(); };
    const ptr = new Map(); let moved = 0, gap = 0;
    canvas.addEventListener('pointerdown', ev => { canvas.setPointerCapture(ev.pointerId); if (!ptr.size) moved = 0; ptr.set(ev.pointerId, [ev.clientX, ev.clientY]); gap = 0; });
    canvas.addEventListener('pointermove', ev => {
      const was = ptr.get(ev.pointerId); if (!was) return;
      const dx = ev.clientX - was[0], dy = ev.clientY - was[1]; moved += Math.abs(dx) + Math.abs(dy); ptr.set(ev.pointerId, [ev.clientX, ev.clientY]);
      if (ptr.size === 1) { if (ev.buttons & 2 || ev.shiftKey) pan(dx, dy); else turn(dx, dy); return; }
      const [a, b] = [...ptr.values()], g = Math.hypot(a[0] - b[0], a[1] - b[1]); if (gap) zoom(gap / g); gap = g; pan(dx / 2, dy / 2);
    });
    const up = ev => { const had = ptr.size; ptr.delete(ev.pointerId); gap = 0; if (ev.type === 'pointerup' && had === 1 && moved < 8 && mvp) { const b = canvas.getBoundingClientRect(); opts.onPick(pick(ev.clientX - b.left, ev.clientY - b.top)); } else if (had > 1) moved = 99; };
    canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('contextmenu', ev => ev.preventDefault());
    canvas.addEventListener('wheel', ev => { ev.preventDefault(); zoom(Math.exp(Math.max(-60, Math.min(60, ev.deltaY)) * .004)); }, { passive: false });
    canvas.addEventListener('keydown', ev => { const k = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] }[ev.key]; if (k) turn(...k); else if (ev.key === '+' || ev.key === '=') zoom(.85); else if (ev.key === '-') zoom(1.18); else return; ev.preventDefault(); });
    new ResizeObserver(draw).observe(host);
    return { setScene, look: ({ fit, ...v }) => { Object.assign(cam, v); if (fit && host.clientWidth) cam.dist = Math.max(cam.dist, fit / (2 * FOV * Math.min(1.6, host.clientWidth / host.clientHeight))); draw(); }, camera: () => ({ ...cam }), zoom, redraw: draw, screenOf: p => mvp && toScreen(W(p)) };
  }
  window.qprDesign3d = { create };
})();
