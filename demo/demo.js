// The public demo: a wall is put together, then a solved route is shown on it, position by position.
// All data comes from walls.json and the folder of each wall (see demodata.py).
'use strict';
{
const $ = id => document.getElementById(id);
const LIMBS = ['Left hand', 'Right hand', 'Left foot', 'Right foot'], SMALL = matchMedia('(max-width:900px)'), STILL = matchMedia('(prefers-reduced-motion:reduce)').matches;
const ACCENT = 0xf0a83c, MARK = 0xf4f6fa, SECONDS_PER_PIECE = 1.1, SECONDS_PER_POSITION = 2.6, ARROW = 0.75;  // metres per body weight

// ---- packed numbers: differences as variable-length bytes in base64
function ints(text) {
  const s = atob(text), out = new Int32Array(s.length); let n = 0, v = 0, shift = 0;
  for (let i = 0; i < s.length; i++) { const b = s.charCodeAt(i); v |= (b & 127) << shift;
    if (b & 128) shift += 7; else { out[n++] = v & 1 ? -((v >>> 1) + 1) : v >>> 1; v = shift = 0; } }
  return out.subarray(0, n); }
function points(p) {
  const d = ints(p.data), out = new Float32Array(d.length), sum = [0, 0, 0];
  for (let i = 0; i < d.length; i++) out[i] = (sum[i % 3] += d[i]) * p.step;
  return out; }
function faces(text) { const d = ints(text), out = new Uint32Array(d.length); let sum = 0; for (let i = 0; i < d.length; i++) out[i] = sum += d[i]; return out; }

async function load(url, told) {
  const answer = await fetch(url); if (!answer.ok) throw new Error(`${url}: ${answer.status}`);
  if (!answer.body) return answer.json();
  const reader = answer.body.getReader(), parts = []; let size = 0;
  for (;;) { const {done, value} = await reader.read(); if (done) break; parts.push(value); size += value.length; told?.(size / 1e6); }
  return JSON.parse(await new Blob(parts).text()); }

// ---- scene
const canvas = $('c'), renderer = new THREE.WebGLRenderer({canvas, antialias:true});
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.shadowMap.autoUpdate = false;  // only when something in the scene moves, not with the camera
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(36, 1, 0.05, 60); scene.background = new THREE.Color(0x23272e);
scene.add(new THREE.HemisphereLight(0xffffff, 0x74777e, 1.7));
const lamp = new THREE.DirectionalLight(0xfff1dd, 2.1); lamp.castShadow = true; lamp.shadow.mapSize.set(2048, 2048); lamp.shadow.normalBias = 0.015; lamp.shadow.bias = -0.0005; scene.add(lamp, lamp.target);
const V = (...a) => new THREE.Vector3(...a);
const wallGroup = new THREE.Group(), marks = new THREE.Group(); scene.add(wallGroup, marks);
const skin = new THREE.MeshStandardMaterial({color:0xb98d75, roughness:0.8}), bodyGeometry = new THREE.BufferGeometry(), body = new THREE.Mesh(bodyGeometry, skin);
body.castShadow = body.receiveShadow = true; body.visible = false; body.frustumCulled = false; scene.add(body);
let dirty = true;

function solid(part, smooth) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(points(part.points), 3)); g.setIndex(new THREE.BufferAttribute(faces(part.faces), 1));
  if (smooth) g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({color:part.color, roughness:0.85, side:THREE.DoubleSide, flatShading:!smooth}));
  m.castShadow = m.receiveShadow = true; return m; }

// ---- camera: it follows the climber until the visitor turns the view
const orbit = {target:V(), radius:7, theta:0.3, phi:1.45}; let goal = null, own = false, wallBox = new THREE.Box3();
// The view from a given side that just holds all points, clear of the caption at the top and the labels at the sides.
function fit(list, theta, phi, top, side, bottom, least) {
  const t = Math.tan(camera.fov * Math.PI / 360), out = V(Math.sin(phi) * Math.sin(theta), Math.cos(phi), Math.sin(phi) * Math.cos(theta)), right = V(Math.cos(theta), 0, -Math.sin(theta)), up = V().crossVectors(out, right);
  const target = new THREE.Box3().setFromPoints(list).getCenter(V()), d = V(), roomX = 2 - 4 * side / wide, roomY = 2 - 2 * (top + bottom) / high, midY = (bottom - top) / high; let radius = 5;
  for (let k = 0; k < 12; k++) {
    let x0 = 9, x1 = -9, y0 = 9, y1 = -9;
    for (const p of list) { d.copy(p).sub(target); const z = Math.max(0.2, radius - d.dot(out)) * t, x = d.dot(right) / z / camera.aspect, y = d.dot(up) / z; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    target.addScaledVector(right, (x0 + x1) / 2 * radius * t * camera.aspect).addScaledVector(up, ((y0 + y1) / 2 - midY) * radius * t);
    radius = Math.max(least, radius * Math.max((x1 - x0) / roomX, (y1 - y0) / roomY)); }
  return {target, radius, theta, phi}; }
function wallView() { return fit(wall.corners, 0.28, 1.47, SMALL.matches ? 70 : 40, 14, 18, 1); }
function climberView(k) {
  const s = wall.route.stances[k], list = s.points.filter(Boolean).map(p => V(...p)), before = k && wall.route.stances[k - 1].points[wall.route.moves[k - 1].limb];
  if (before) list.push(V(...before));
  if ($('forces').checked) s.points.forEach((p, l) => { if (p && s.forces[l]) list.push(V(...p.map((x, i) => x + ARROW * s.forces[l][i]))); });
  for (let i = 0; i < s.unpacked.length; i += 600) list.push(V(s.unpacked[i], s.unpacked[i + 1], s.unpacked[i + 2]));
  return fit(list, 0.42, 1.42, $('now').offsetTop + $('now').offsetHeight + 24, SMALL.matches ? 48 : 90, 30, 3.4); }
function place() {
  const {target:t, radius:r, theta, phi} = orbit;
  camera.position.set(t.x + r * Math.sin(phi) * Math.sin(theta), t.y + r * Math.cos(phi), t.z + r * Math.sin(phi) * Math.cos(theta)); camera.lookAt(t); camera.updateMatrixWorld(); dirty = true; }
function aim(view, now) { goal = view; if (now || STILL) { orbit.target.copy(view.target); for (const k of ['radius', 'theta', 'phi']) orbit[k] = view[k]; goal = null; place(); } }
function follow(now) { if (own || !wall) return; aim(part === 'route' ? climberView(at) : wallView(), now); }
function turned() { own = true; goal = null; $('reset').hidden = false; }
const touches = new Map(); let pinch = 0;
canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('pointerdown', e => { canvas.setPointerCapture(e.pointerId); touches.set(e.pointerId, {x:e.clientX, y:e.clientY, pan:e.button === 2 || e.shiftKey}); pinch = 0; });
for (const kind of ['pointerup', 'pointercancel']) canvas.addEventListener(kind, e => { touches.delete(e.pointerId); pinch = 0; });
canvas.addEventListener('pointermove', e => {
  const d = touches.get(e.pointerId); if (!d) return;
  const dx = e.clientX - d.x, dy = e.clientY - d.y; if (!dx && !dy) return;
  d.x = e.clientX; d.y = e.clientY; turned();
  if (touches.size === 2) { const [a, b] = [...touches.values()], now = Math.hypot(a.x - b.x, a.y - b.y); if (pinch) zoom(pinch / now); pinch = now; }
  if (d.pan || touches.size === 2) { const k = orbit.radius * 0.0012 / touches.size, m = camera.matrixWorld;
    orbit.target.addScaledVector(V().setFromMatrixColumn(m, 0), -dx * k).addScaledVector(V().setFromMatrixColumn(m, 1), dy * k); }
  else { orbit.theta -= dx * 0.006; orbit.phi = Math.min(2.6, Math.max(0.15, orbit.phi - dy * 0.006)); }
  place(); });
const zoom = f => { orbit.radius = Math.min(20, Math.max(0.4, orbit.radius * f)); };
canvas.addEventListener('wheel', e => { e.preventDefault(); turned(); zoom(Math.exp(e.deltaY * 0.001)); place(); }, {passive:false});
$('reset').onclick = () => { own = false; $('reset').hidden = true; follow(); };

// ---- labels over the picture
let tags = [];
function setTags(list) { $('tags').textContent = ''; tags = list.map(({text, at, moved}) => { const el = document.createElement('div'); el.className = 'tag' + (moved ? ' moved' : ''); el.textContent = text; $('tags').append(el);
  return {el, at, w:el.offsetWidth, h:el.offsetHeight, moved}; }); dirty = true; }
function placeTags() {
  const w = wide, h = high, box = $('now').hidden ? null : $('now'), taken = box ? [[0, 0, box.offsetLeft + box.offsetWidth, box.offsetTop + box.offsetHeight]] : [];
  const spots = tags.map(t => { const q = V().copy(t.at).project(camera); return {t, x:(q.x + 1) / 2 * w, y:(1 - q.y) / 2 * h}; });
  const middle = spots.reduce((s, p) => s + p.x, 0) / (spots.length || 1);
  for (const {t, x, y} of [...spots].sort((a, b) => b.t.moved - a.t.moved)) {
    const left = Math.max(4, Math.min(w - t.w - 4, x < middle ? x - t.w - 16 : x + 16)); let top = Math.max(4, Math.min(h - t.h - 4, y - t.h / 2));
    for (let k = 0; k < 12; k++) { const hit = taken.find(r => left < r[2] + 3 && left + t.w > r[0] - 3 && top < r[3] + 3 && top + t.h > r[1] - 3); if (!hit) break; top = hit[3] + 4; }
    taken.push([left, top, left + t.w, top + t.h]); t.el.style.transform = `translate(${left.toFixed(1)}px,${top.toFixed(1)}px)`; } }

// ---- state: `part` is build or route; `time` counts pieces (it runs between whole numbers), `at` is the position shown
let walls = [], wall = null, part = 'build', time = 0, heading = null, at = 0, playing = false, held = 0, fade = null;
const pieceWords = p => `${p.tone} ${p.kind}`, find = name => wall.pieces.find(p => p.name === name);
const last = () => part === 'build' ? wall.pieces.length : wall.route.stances.length - 1;
const percent = f => f ? Math.round(100 * Math.hypot(...f)) : 0;

function overlay(color) { return new THREE.MeshBasicMaterial({color, depthTest:false, transparent:true}); }
function ball(p, r, color) { const m = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), overlay(color)); m.position.set(...p); m.renderOrder = 10; return m; }
function rod(a, b, r, color, cone) {
  const from = V(...a), way = V(...b).sub(from), len = way.length(), head = cone ? Math.min(0.08, 0.45 * len) : 0, g = new THREE.Group();
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len - head, 10), overlay(color)); shaft.position.y = (len - head) / 2; g.add(shaft);
  if (cone) { const tip = new THREE.Mesh(new THREE.ConeGeometry(2.8 * r, head, 16), overlay(color)); tip.position.y = len - head / 2; g.add(tip); }
  g.children.forEach(m => { m.renderOrder = 11; }); g.position.copy(from); g.quaternion.setFromUnitVectors(V(0, 1, 0), way.normalize()); return g; }

function showSkin(k) {
  const s = wall.route.stances[k]; s.unpacked ??= points(s.skin);
  if (wall.route.shown !== k) { bodyGeometry.setAttribute('position', new THREE.BufferAttribute(s.unpacked, 3)); bodyGeometry.computeVertexNormals(); wall.route.shown = k; }
  body.visible = true; }
function showMarks() {
  marks.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); }); marks.clear();
  if (part !== 'route') return setTags([]);
  const s = wall.route.stances[at], move = at ? wall.route.moves[at - 1] : null, forces = $('forces').checked, list = [];
  s.points.forEach((p, l) => { if (!p) return;
    const moved = move?.limb === l, f = s.forces[l], share = percent(f);
    marks.add(ball(p, moved ? 0.026 : 0.017, moved ? ACCENT : MARK));
    if (forces && share >= 1) marks.add(rod(p, p.map((x, i) => x + ARROW * f[i]), 0.011, moved ? ACCENT : MARK, true));
    list.push({text:forces ? `${LIMBS[l]} ${share} %` : LIMBS[l], at:V(...p), moved}); });
  if (move) { const before = wall.route.stances[at - 1].points[move.limb], now = s.points[move.limb];  // where the limb was: dots, not a path
    if (before && now) { const a = V(...before), b = V(...now), n = Math.max(2, Math.round(a.distanceTo(b) / 0.055));
      marks.add(ball(before, 0.013, ACCENT)); for (let i = 1; i < n; i++) marks.add(ball(a.clone().lerp(b, i / n).toArray(), 0.006, ACCENT)); } }
  setTags(list); }

function words() {
  const [title, line, extra] = $('now').children; $('now').hidden = false; extra.textContent = '';
  if (part === 'build') {
    const n = wall.pieces.length, k = Math.ceil(time - 1e-6), p = wall.pieces[k - 1];
    title.textContent = p ? `${p.name}, ${pieceWords(p)}` : 'The bare wall'; line.textContent = p ? `Piece ${k} of ${n}` : `${n} pieces to come`; return; }
  const s = wall.route.stances[at], move = at ? wall.route.moves[at - 1] : null, n = wall.route.moves.length;
  if (!move) { title.textContent = 'Start position'; line.textContent = 'All hands and feet are on the start holds'; }
  else { const from = wall.route.stances[at - 1].holds[move.limb], to = s.holds[move.limb];
    title.textContent = `Move ${at} of ${n}: ${LIMBS[move.limb].toLowerCase()} to ${to}`;
    line.textContent = `From the ${pieceWords(find(from))} ${from} to the ${pieceWords(find(to))} ${to}` + (at === n ? '. Both hands are on the finish hold.' : '');
    if (move.momentum) extra.textContent = 'May need momentum'; }
  $('limbs').textContent = '';
  s.holds.forEach((name, l) => { const row = document.createElement('div'), a = document.createElement('dt'), b = document.createElement('dd'), c = document.createElement('dd');
    if (move?.limb === l) row.className = 'moved';
    a.textContent = LIMBS[l]; b.textContent = name ? `${name}, ${pieceWords(find(name))}` : 'free'; c.textContent = $('forces').checked ? `${percent(s.forces[l])} %` : '';
    row.append(a, b, c); $('limbs').append(row); }); }

function show() {
  if (!wall) return;
  const build = part === 'build', n = wall.pieces.length;
  wall.pieces.forEach((p, k) => { const u = build ? Math.min(1, Math.max(0, time - k)) : 1, away = Math.pow(1 - u, 3);
    p.group.visible = u > 0; p.group.position.copy(p.out).multiplyScalar(away * 1.5); });
  if (build) body.visible = false; else showSkin(at);
  const step = build ? Math.floor(time + 1e-6) : at, slider = $('time');
  slider.max = last(); slider.value = build ? Math.ceil(time - 1e-6) : at;
  slider.setAttribute('aria-valuetext', build ? `${step} of ${n} pieces` : at ? `Move ${at}` : 'Start position');
  [...$('dots').children].forEach((d, k) => d.classList.toggle('on', k <= step));
  $('play').textContent = playing ? 'Pause' : 'Play'; $('back').disabled = build && step === 0 && !time; $('next').disabled = !build && at === last();
  words(); renderer.shadowMap.needsUpdate = dirty = true; }

function dots() { const n = last(); $('dots').textContent = ''; for (let k = 0; k <= n; k++) { const i = document.createElement('i'); i.style.left = `${100 * k / n}%`;
  if (part === 'route' && k && wall.route.moves[k - 1].momentum) i.className = 'big'; $('dots').append(i); } }
function setPart(name) {
  part = name; held = 0; heading = null; fade = null; skin.opacity = 1; skin.transparent = false; body.castShadow = true;
  for (const p of ['build', 'route']) $('to-' + p).setAttribute('aria-pressed', p === name);
  $('about-build').hidden = name !== 'build'; $('about-route').hidden = $('about-moves').hidden = name !== 'route'; dots(); show(); showMarks(); follow(); }
function goTo(k) {  // a position of the climb: the old one fades out, the new one fades in, nothing moves in between
  k = Math.min(last(), Math.max(0, k)); held = 0; if (k === at && !fade) return;
  if (STILL) { at = k; show(); showMarks(); follow(); return; }
  fade = {to:k, t:fade && !fade.swapped ? fade.t : 0, swapped:false}; }
function stepTo(k) {
  playing = false;
  if (part === 'build') { if (k > wall.pieces.length) { if (wall.route) { at = 0; setPart('route'); } } else { heading = Math.max(0, k); show(); } }
  else if (k < 0) { time = wall.pieces.length; setPart('build'); } else { goTo(k); show(); } }
const current = () => part === 'build' ? heading ?? time : fade ? fade.to : at;
$('play').onclick = () => {
  if (!playing && part === 'route' && at === last()) goTo(0);
  if (!playing && part === 'build' && time >= wall.pieces.length && !wall.route) time = 0;
  playing = !playing; heading = null; show(); };
$('next').onclick = () => stepTo(Math.floor(current() + 1e-6) + 1);
$('back').onclick = () => stepTo(Math.ceil(current() - 1e-6) - 1);
$('time').oninput = () => { const k = +$('time').value; playing = false; if (part === 'build') { heading = null; time = k; show(); } else { fade = null; skin.opacity = 1; skin.transparent = false; body.castShadow = true; at = k; show(); showMarks(); follow(); } };
$('to-build').onclick = () => { playing = !STILL; time = 0; setPart('build'); };
$('to-route').onclick = () => { playing = false; at = 0; setPart('route'); };
$('forces').onchange = () => { $('force-note').hidden = !$('forces').checked; show(); showMarks(); follow(); };
addEventListener('keydown', e => { if (!wall || e.target.tagName === 'INPUT' || e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key === 'ArrowRight') { e.preventDefault(); stepTo(Math.floor(current() + 1e-6) + 1); } else if (e.key === 'ArrowLeft') { e.preventDefault(); stepTo(Math.ceil(current() - 1e-6) - 1); }
  else if (e.key === ' ' && e.target.tagName !== 'BUTTON' && e.target.tagName !== 'A') { e.preventDefault(); $('play').click(); } });

// ---- loading a wall
async function open(entry) {
  playing = false; wall = null; $('now').hidden = true; body.visible = false; marks.clear(); setTags([]); $('to-route').disabled = true; $('wait').hidden = false;
  document.querySelectorAll('#walls button').forEach(b => b.setAttribute('aria-pressed', b.dataset.id === entry.id));
  $('scan').textContent = entry.scan;
  const got = await load(`${entry.folder}/wall.json`, mb => { $('wait').textContent = `Loading the wall, ${mb.toFixed(1)} MB`; });
  wallGroup.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); }); wallGroup.clear();
  const bare = new THREE.Group(); got.wall.forEach(p => bare.add(solid(p, false))); wallGroup.add(bare); wallBox.setFromObject(bare);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(5, 64), new THREE.MeshStandardMaterial({color:0x3a3f48, roughness:1})); floor.rotation.x = -Math.PI / 2; floor.position.set((wallBox.min.x + wallBox.max.x) / 2, wallBox.min.y - 0.002, 1); floor.receiveShadow = true; wallGroup.add(floor);
  const pieces = got.pieces.map(p => { const group = new THREE.Group(), round = p.parts.reduce((n, q) => n + q.points.count, 0) > 100;
    p.parts.forEach(q => group.add(solid(q, round))); wallGroup.add(group); return {...p, parts:null, group, out:V(...p.out)}; });
  const middle = wallBox.getCenter(V()), r = 0.62 * wallBox.getSize(V()).length();
  lamp.target.position.copy(middle); lamp.position.copy(middle).addScaledVector(V(-0.55, 0.75, 1).normalize(), 2 * r);
  Object.assign(lamp.shadow.camera, {left:-r, right:r, bottom:-r, top:r, near:0.1, far:4 * r}); lamp.shadow.camera.updateProjectionMatrix();
  measure(); const corners = []; bare.children.forEach(m => { const q = m.geometry.attributes.position; for (let i = 0; i < q.count; i++) corners.push(V().fromBufferAttribute(q, i)); });
  wall = {entry, pieces, corners, route:null}; $('wait').hidden = true; time = STILL ? pieces.length : 0; at = 0; own = false; $('reset').hidden = true; setPart('build'); follow(true);
  playing = !STILL; show();
  const mine = wall, button = $('to-route'); button.textContent = '2. Loading';  // the climb loads while the wall goes up
  const route = await load(`${entry.folder}/route.json`, mb => { button.textContent = `2. Loading, ${mb.toFixed(1)} MB`; });
  if (wall !== mine) return;
  bodyGeometry.setIndex(new THREE.BufferAttribute(faces(route.faces), 1)); route.shown = null; wall.route = route;
  const quick = route.moves.map((m, k) => m.momentum ? k + 1 : 0).filter(Boolean), list = quick.length > 1 ? `${quick.slice(0, -1).join(', ')} and ${quick.at(-1)}` : `${quick}`;
  $('summary').textContent = `${route.stances.length} positions, joined by ${route.moves.length} moves of one hand or foot. In each one a virtual ${route.mass_kg} kg climber can hold still: the forces balance, nothing slips and no joint is overloaded, for the grip and strength we assume.`;
  $('momentum-note').textContent = quick.length ? `Moves ${list}, ringed under the slider, may need momentum. For these the program found no balanced position on the other three limbs. That is no proof that there is none.` : '';
  button.textContent = '2. The climb'; button.disabled = false; show(); }

// ---- loop: draws only when something changed
let before = performance.now(), wide = 0, high = 0;
function measure() {  // also before a wall is framed: a page opened in the background draws no frame yet
  const w = $('view').clientWidth || 1, h = $('view').clientHeight || 1; if (w === wide && h === high) return;
  wide = w; high = h; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); if (wall) follow(true); place(); }
function frame(now) {
  const dt = Math.min(0.1, (now - before) / 1000); before = now; measure();
  if (wall) {
    if (part === 'build') {
      const n = wall.pieces.length;
      if (playing) { if (time < n) { time = Math.min(n, time + dt / SECONDS_PER_PIECE); show(); } else { held += dt; if (held > 1.2 && wall.route) { at = 0; setPart('route'); } } }
      else if (heading !== null) { const way = heading - time, by = dt * Math.max(1.4, 2.5 * Math.abs(way)); time = Math.abs(way) <= by || STILL ? heading : time + Math.sign(way) * by; if (time === heading) heading = null; show(); } }
    else if (playing && !fade) { held += dt; if (held > SECONDS_PER_POSITION) { if (at < last()) goTo(at + 1); else { playing = false; show(); } } }
    if (fade) { fade.t += dt / 0.16; const u = Math.min(1, fade.t);
      if (!fade.swapped && u >= 1) { at = fade.to; fade.swapped = true; fade.t = 0; show(); showMarks(); follow(); }
      else if (fade.swapped && u >= 1) fade = null;
      skin.transparent = !!fade; skin.opacity = !fade ? 1 : fade.swapped ? Math.min(1, fade.t) : 1 - u; const casts = skin.opacity > 0.5; if (casts !== body.castShadow) { body.castShadow = casts; renderer.shadowMap.needsUpdate = true; } dirty = true; } }
  if (goal) { const f = 1 - Math.exp(-5 * dt); orbit.target.lerp(goal.target, f); let off = orbit.target.distanceTo(goal.target); for (const k of ['radius', 'theta', 'phi']) { orbit[k] += f * (goal[k] - orbit[k]); off += Math.abs(goal[k] - orbit[k]); } if (off < 1e-3) goal = null; place(); }
  if (dirty) { dirty = false; renderer.render(scene, camera); placeTags(); }
  requestAnimationFrame(frame); }

load('walls.json').then(list => {
  walls = list;
  for (const w of walls) { const li = document.createElement('li'), b = document.createElement('button'), s = document.createElement('small'); b.dataset.id = w.id; b.textContent = w.name; s.textContent = w.folder ? 'solved' : 'not solved yet'; b.append(s); b.disabled = !w.folder; b.onclick = () => open(w).catch(failed); li.append(b); $('walls').append(li); }
  requestAnimationFrame(frame); return open(walls.find(w => w.folder)); }).catch(failed);
function failed(error) { $('wait').hidden = false; $('wait').textContent = 'The 3D data could not be loaded. Please reload the page.'; console.error(error); }
}
