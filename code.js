// Figma Bridge: runs in the Figma plugin sandbox.
// Conservative syntax on purpose (no ?. / ?? / spread): the sandbox has rejected them before.
figma.showUI(__html__, { width: 320, height: 560 });

var LAYER = 'Figma Bridge (agents)';
var FONT = { family: 'Inter', style: 'Medium' };
var fontReady = figma.loadFontAsync(FONT);
var WHITE = { r: 1, g: 1, b: 1 };
var PALETTE = [
  { r: 0.95, g: 0.3, b: 0.25 }, { r: 0.15, g: 0.55, b: 0.95 }, { r: 0.1, g: 0.65, b: 0.4 },
  { r: 0.6, g: 0.35, b: 0.9 }, { r: 0.95, g: 0.55, b: 0.1 }, { r: 0.9, g: 0.25, b: 0.6 }
];

// Tweak me: how an agent name maps to its cursor colour.
function agentColor(agent) {
  var h = 0;
  for (var i = 0; i < agent.length; i++) h = (h * 31 + agent.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

function solid(color) { return [{ type: 'SOLID', color: color }]; }
function isLayer(n) { return n.name === LAYER; }
// Keeps cursors and notes readable when the user is zoomed far out.
function scale() { return Math.max(1, 1 / figma.viewport.zoom); }

function bare(name) {
  var f = figma.createFrame();
  f.name = name; f.fills = []; f.clipsContent = false; f.resize(1, 1); f.x = 0; f.y = 0;
  return f;
}

// One locked container at the page origin, so child x/y equal page coordinates.
function layer() {
  var l = figma.currentPage.findChild(isLayer);
  if (!l) { l = bare(LAYER); l.locked = true; }
  figma.currentPage.appendChild(l); // keep on top
  return l;
}

function label(text, s, fill, textColor) {
  var f = figma.createFrame();
  f.layoutMode = 'VERTICAL'; f.primaryAxisSizingMode = 'AUTO'; f.counterAxisSizingMode = 'AUTO';
  f.paddingLeft = f.paddingRight = 6 * s; f.paddingTop = f.paddingBottom = 4 * s;
  f.cornerRadius = 4 * s; f.fills = solid(fill);
  var t = figma.createText();
  t.fontName = FONT; t.fontSize = 11 * s; t.characters = text; t.fills = solid(textColor);
  f.appendChild(t);
  return f;
}

async function get(id) {
  if (!id) throw new Error('this op needs "id"');
  var node = await figma.getNodeByIdAsync(id);
  if (!node) throw new Error('no node with id ' + id);
  return node;
}

// Cursors and notes are drawn on the current page only.
async function onPage(id) {
  var node = await get(id);
  var p = node;
  while (p && p.type !== 'PAGE') p = p.parent;
  if (p !== figma.currentPage) throw new Error('node is on page "' + (p ? p.name : '?') + '"; open that page in Figma first');
  if (!node.absoluteBoundingBox) throw new Error('node has no position on the canvas');
  return node;
}

function summarize(n, depth, budget) {
  budget.left--;
  var o = { id: n.id, name: n.name, type: n.type };
  var b = n.absoluteBoundingBox;
  if (b) o.box = [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)];
  if (n.type === 'TEXT') o.text = n.characters.slice(0, 200);
  if (n.visible === false) o.hidden = true;
  if ('children' in n) {
    var kids = n.children.filter(function (k) { return !isLayer(k); });
    if (depth > 0 && budget.left > 0) {
      o.children = [];
      for (var i = 0; i < kids.length; i++) {
        if (budget.left <= 0) { o.more = kids.length - i; budget.truncated = true; break; }
        o.children.push(summarize(kids[i], depth - 1, budget));
      }
    } else if (kids.length) o.childCount = kids.length;
  }
  return o;
}

function groupKids(n) {
  return 'children' in n ? n.children.filter(function (k) { return !isLayer(k) && k.visible && 'children' in k && k.children.length; }) : [];
}

// What "Analyze" reviews: the selection, or the open page. One part goes to one agent.
function targets() {
  var parts = figma.currentPage.selection.slice();
  if (!parts.length) parts = figma.currentPage.children.slice();
  parts = parts.filter(function (n) { return !isLayer(n) && n.visible && n.absoluteBoundingBox; });
  if (parts.length) figma.viewport.scrollAndZoomIntoView(parts);
  var groups = parts.filter(function (n) { return 'children' in n && n.children.length; });
  if (groups.length) parts = groups; // a loose label is not worth an agent
  // Split the biggest parts until there is enough work for many agents.
  // shortcut: loose leaf layers directly inside a split part get no agent, hand them to the nearest part if that matters.
  while (parts.length < 12) {
    var big = parts.filter(function (n) { return groupKids(n).length > 1; })
      .sort(function (a, b) { return groupKids(b).length - groupKids(a).length; })[0];
    if (!big) break;
    parts = parts.filter(function (n) { return n !== big; }).concat(groupKids(big));
  }
  return { type: 'targets', ids: parts.slice(0, 24).map(function (n) { return n.id; }), total: parts.length };
}

function removeCursors() {
  var l = figma.currentPage.findChild(isLayer);
  if (l) l.children.filter(function (n) { return n.name.indexOf('cursor:') === 0; }).forEach(function (n) { n.remove(); });
}

// Notes stay out of the document. They live in the storage of the plugin on this computer, one list for each page.
// shortcut: the list is local to one person, move it to pluginData on the page if a team must share it.
var notes = [], notesReady;
function notesKey() { return 'notes:' + figma.root.name + ':' + figma.currentPage.id; }
function showNotes() { figma.ui.postMessage({ type: 'notes', notes: notes }); }
function saveNotes() { figma.clientStorage.setAsync(notesKey(), notes); showNotes(); }
function loadNotes() {
  notesReady = figma.clientStorage.getAsync(notesKey()).then(function (n) { notes = n || []; showNotes(); });
}
loadNotes();
figma.on('currentpagechange', loadNotes);

var DETAIL = ['name', 'type', 'visible', 'opacity', 'x', 'y', 'width', 'height', 'rotation', 'cornerRadius',
  'fills', 'strokes', 'strokeWeight', 'effects', 'layoutMode', 'itemSpacing', 'paddingLeft', 'paddingRight',
  'paddingTop', 'paddingBottom', 'primaryAxisAlignItems', 'counterAxisAlignItems', 'layoutSizingHorizontal',
  'layoutSizingVertical', 'constraints', 'characters', 'fontSize', 'fontName', 'lineHeight', 'letterSpacing',
  'textAlignHorizontal', 'description'];

var OPS = {
  selection: async function () {
    return figma.currentPage.selection.map(function (n) { return { id: n.id, name: n.name, type: n.type }; });
  },

  tree: async function (c) {
    var root = c.id ? await get(c.id) : figma.currentPage;
    var budget = { left: 300 };
    var out = summarize(root, c.depth === undefined ? 2 : c.depth, budget);
    if (budget.truncated) out.truncated = 'node cap reached; call tree on a child id';
    return out;
  },

  node: async function (c) {
    var n = await get(c.id), o = { id: n.id };
    DETAIL.forEach(function (k) {
      if (!(k in n)) return;
      var v;
      try { v = n[k]; } catch (e) { return; } // some props throw outside auto-layout
      o[k] = v === figma.mixed ? 'mixed' : v;
    });
    if (n.type === 'INSTANCE') {
      var main = await n.getMainComponentAsync();
      if (main) o.mainComponent = { id: main.id, name: main.name };
    }
    return o;
  },

  export: async function (c) {
    var n = await get(c.id);
    if (!('exportAsync' in n)) throw new Error('node cannot be exported');
    var w = n.width || 800;
    var bytes = await n.exportAsync({ format: 'PNG', constraint: { type: 'SCALE', value: Math.min(2, 1600 / w) } });
    return { bytes: bytes, name: n.id };
  },

  cursor: async function (c) {
    var node = await onPage(c.id), b = node.absoluteBoundingBox;
    await fontReady;
    var l = layer(), s = scale(), color = agentColor(c.agent), name = 'cursor:' + c.agent;
    l.children.filter(function (n) { return n.name === name; }).forEach(function (n) { n.remove(); });
    var g = bare(name);
    l.appendChild(g);

    var ring = figma.createRectangle();
    ring.x = b.x; ring.y = b.y; ring.resize(Math.max(b.width, 0.01), Math.max(b.height, 0.01));
    ring.fills = []; ring.strokes = solid(color); ring.strokeWeight = 2 * s; ring.strokeAlign = 'OUTSIDE';
    g.appendChild(ring);

    var arrow = figma.createVector();
    arrow.vectorPaths = [{ windingRule: 'NONZERO', data: 'M 0 0 L 0 16 L 4.5 12 L 11 12 Z' }];
    arrow.fills = solid(color); arrow.strokes = solid(WHITE); arrow.strokeWeight = 1;
    arrow.rescale(s);
    arrow.x = b.x + b.width / 2; arrow.y = b.y + b.height / 2;
    g.appendChild(arrow);

    var tag = label(c.agent + (c.text ? ' · ' + String(c.text).slice(0, 60) : ''), s, color, WHITE);
    tag.x = arrow.x + 12 * s; tag.y = arrow.y + 16 * s;
    g.appendChild(tag);

    if (c.follow) figma.viewport.scrollAndZoomIntoView([node]);
    return { at: node.id, name: node.name };
  },

  annotate: async function (c) {
    if (!c.text) throw new Error('annotate needs "text"');
    var node = await onPage(c.id);
    await notesReady;
    var col = agentColor(c.agent);
    notes.push({ agent: c.agent, id: node.id, layer: node.name, text: String(c.text).slice(0, 500),
      color: 'rgb(' + [col.r, col.g, col.b].map(function (v) { return Math.round(v * 255); }).join(',') + ')' });
    saveNotes();
    var out = { notes: notes.length };
    if (c.native) { // Dev Mode annotation: it is written into the file and "clear" does not remove it, so it is opt-in.
      try { node.annotations = (node.annotations || []).concat([{ label: c.text }]); out.native = true; }
      catch (e) { out.native = String(e.message || e); }
    }
    return out;
  },

  clear: async function (c) {
    await notesReady;
    var before = notes.length;
    notes = c.all ? [] : notes.filter(function (n) { return n.agent !== c.agent; });
    saveNotes();
    var l = figma.currentPage.findChild(isLayer), cursors = 0;
    if (l && c.all) { cursors = l.children.length; l.remove(); }
    else if (l) l.children.filter(function (n) { return n.name === 'cursor:' + c.agent; }).forEach(function (n) { cursors++; n.remove(); });
    return { notes: before - notes.length, cursors: cursors };
  }
};

// One command at a time: parallel agents must not interleave canvas edits.
var queue = Promise.resolve();
figma.ui.onmessage = function (msg) {
  if (msg.type === 'ready') { // the window asks for the settings from the last run
    notesReady.then(showNotes);
    return figma.clientStorage.getAsync('config').then(function (c) { if (c) figma.ui.postMessage({ type: 'config', config: c }); });
  }
  if (msg.type === 'targets') {
    figma.clientStorage.setAsync('config', msg.config);
    var t = targets();
    t.config = msg.config;
    return figma.ui.postMessage(t);
  }
  if (msg.type === 'sweep') return removeCursors();
  if (msg.type === 'focus') { // a click on a note in the window
    return figma.getNodeByIdAsync(msg.id).then(function (n) {
      if (!n || !n.absoluteBoundingBox) return figma.notify('That layer is no longer on this page.');
      figma.currentPage.selection = [n];
      figma.viewport.scrollAndZoomIntoView([n]);
    });
  }
  queue = queue.then(function () {
    var c = msg.cmd || {};
    c.agent = String(c.agent || 'agent');
    if (c.id) c.id = String(c.id).replace(/-/g, ':'); // accept ids copied from a Figma URL
    if (!Object.prototype.hasOwnProperty.call(OPS, c.op)) throw new Error('unknown op "' + c.op + '". ops: ' + Object.keys(OPS).join(', '));
    return OPS[c.op](c);
  }).then(function (result) {
    figma.ui.postMessage({ id: msg.id, ok: true, result: result });
  }, function (e) {
    figma.ui.postMessage({ id: msg.id, ok: false, error: String((e && e.message) || e) });
  });
};

// Cursors mean "an agent is here now", so they go when the bridge closes. Notes stay in the window.
figma.on('close', removeCursors);
