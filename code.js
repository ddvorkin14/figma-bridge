// Figma Bridge: runs in the Figma plugin sandbox.
// Conservative syntax on purpose (no ?. / ?? / spread): the sandbox has rejected them before.
figma.showUI(__html__, { width: 320, height: 560 });

var LAYER = 'Figma Bridge (agents)';
var FONT = { family: 'Inter', style: 'Medium' };
var BOLD = { family: 'Inter', style: 'Semi Bold' };
var fontReady = Promise.all([figma.loadFontAsync(FONT), figma.loadFontAsync(BOLD)]);
var GREEN = { r: 0.08, g: 0.6, b: 0.36 }, INK = { r: 0.12, g: 0.13, b: 0.16 };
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
  f.appendChild(textNode(text, FONT, 11 * s, textColor));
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
function reviewable(n) { return !isLayer(n) && !isAfter(n) && n.visible && n.absoluteBoundingBox; }
function picked() { return figma.currentPage.selection.filter(reviewable); }

// The window shows what Analyze will cover before the user presses it.
function showSelection() {
  var p = picked();
  figma.ui.postMessage({ type: 'selection', count: p.length, name: p.length === 1 ? p[0].name : '' });
}
figma.on('selectionchange', showSelection);
figma.on('currentpagechange', showSelection);

function targets() {
  // The user picked layers: review exactly those, one agent for each. Nothing is added, split or dropped.
  var chosen = picked();
  if (chosen.length) {
    figma.viewport.scrollAndZoomIntoView(chosen);
    return { type: 'targets', ids: chosen.slice(0, 24).map(function (n) { return n.id; }), total: chosen.length };
  }
  // Nothing picked: the whole page.
  var parts = figma.currentPage.children.filter(reviewable);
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
var notes = [], fixes = [], kept = [], notesReady;
var KINDS = ['notes', 'fixes', 'kept'];
function storeKey(kind) { return kind + ':' + figma.root.name + ':' + figma.currentPage.id; }
function showNotes() { figma.ui.postMessage({ type: 'notes', notes: notes, fixes: fixes, kept: kept }); }
function saveNotes() {
  var all = [notes, fixes, kept];
  KINDS.forEach(function (k, i) { figma.clientStorage.setAsync(storeKey(k), all[i]); });
  showNotes();
}
function loadNotes() {
  notesReady = Promise.all(KINDS.map(function (k) { return figma.clientStorage.getAsync(storeKey(k)); }))
    .then(function (r) { notes = r[0] || []; fixes = r[1] || []; kept = r[2] || []; showNotes(); });
}
loadNotes();
figma.on('currentpagechange', loadNotes);

// ---- Fix: changes go to an "After" copy of the frame. The original stays as it is. ----
var WORDS = { itemSpacing: 'gap', paddingLeft: 'left padding', paddingRight: 'right padding', paddingTop: 'top padding',
  paddingBottom: 'bottom padding', cornerRadius: 'corner radius', strokeWeight: 'stroke width', opacity: 'opacity',
  fontSize: 'text size', x: 'x', y: 'y', width: 'width', height: 'height', characters: 'text', fill: 'fill', stroke: 'stroke' };

function isAfter(n) { return 'getPluginData' in n && !!n.getPluginData('afterOf'); }
function topOf(node) { var t = node; while (t.parent && t.parent.type !== 'PAGE') t = t.parent; return t; }
function calloutScale(top) { return Math.max(1, top.width / 800); } // bigger frames get bigger callouts

function ensureAfter(top) {
  var all = figma.currentPage.children.filter(isAfter);
  var mine = all.filter(function (n) { return n.getPluginData('afterOf') === top.id; })[0];
  if (mine) return mine;
  var a = top.clone();
  a.name = 'After: ' + top.name;
  a.setPluginData('afterOf', top.id);
  figma.currentPage.appendChild(a);
  if (all.length) { // next in the row, with room for the callouts of the one before
    var last = all.sort(function (p, q) { return q.x - p.x; })[0];
    a.x = last.x + last.width + 400 * calloutScale(last); a.y = last.y;
  } else { // the After zone starts under everything else on the page
    var rest = figma.currentPage.children.filter(function (n) { return n !== a && !isLayer(n) && n.absoluteBoundingBox; });
    a.x = Math.min.apply(null, rest.map(function (n) { return n.x; }));
    a.y = Math.max.apply(null, rest.map(function (n) { return n.y + n.height; })) + 400;
  }
  return a;
}

// The same layer in the After copy: follow the same child positions down from the top.
function twin(top, node, after) {
  var path = [];
  for (var n = node; n !== top; n = n.parent) path.unshift(n.parent.children.indexOf(n));
  var t = after;
  for (var i = 0; i < path.length; i++) t = t && 'children' in t ? t.children[path[i]] : null;
  if (!t || t.type !== node.type) throw new Error('the After copy no longer matches the original. Delete the fixes and run Fix again');
  return t;
}

function hex(paints) {
  if (typeof paints === 'string') return paints;
  var p = paints && paints[0];
  if (!p) return 'none';
  if (p.type !== 'SOLID') return p.type.toLowerCase();
  return '#' + [p.color.r, p.color.g, p.color.b].map(function (v) { return ('0' + Math.round(v * 255).toString(16)).slice(-2); }).join('').toUpperCase();
}
function shown(key, v) {
  if (key === 'fill' || key === 'stroke') return hex(v);
  if (key === 'characters') return '"' + String(v).slice(0, 40) + '"';
  return String(Math.round(v * 100) / 100);
}

async function loadFonts(n) {
  var names = n.characters.length ? n.getRangeAllFontNames(0, n.characters.length) : [n.fontName];
  await Promise.all(names.map(figma.loadFontAsync));
}

// Sets one value and returns the old one. "Undo" calls this again with the old value.
async function setValue(n, key, value) {
  var old;
  if (key === 'fill' || key === 'stroke') {
    var prop = key === 'fill' ? 'fills' : 'strokes';
    if (!(prop in n) || n[prop] === figma.mixed) throw new Error('cannot set ' + key + ' on this ' + n.type);
    old = n[prop];
    if (typeof value === 'string') {
      var m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value);
      if (!m) throw new Error(key + ' must be a colour like "#1A2B3C"');
      value = solid({ r: parseInt(m[1], 16) / 255, g: parseInt(m[2], 16) / 255, b: parseInt(m[3], 16) / 255 });
    }
    n[prop] = value;
    return old;
  }
  if (key === 'characters') {
    if (n.type !== 'TEXT') throw new Error('only a TEXT node has characters');
    await loadFonts(n);
    old = n.characters; n.characters = String(value);
    return old;
  }
  if (!(key in n) || n[key] === figma.mixed) throw new Error('cannot set ' + key + ' on this ' + n.type);
  // Padding and gap do nothing without auto layout, so refuse a fix that would change nothing.
  if ((key === 'itemSpacing' || key.indexOf('padding') === 0) && n.layoutMode === 'NONE') throw new Error('this frame has no auto layout, so ' + key + ' has no effect. Change x, y, width or height of the layers');
  if (typeof value !== 'number' || !isFinite(value)) throw new Error(key + ' must be a number');
  old = n[key];
  if (key === 'fontSize') await loadFonts(n);
  if (key === 'width') n.resize(value, n.height);
  else if (key === 'height') n.resize(n.width, value);
  else n[key] = value;
  return old;
}

function textNode(chars, font, size, color, wrap) {
  var t = figma.createText();
  t.fontName = font; t.fontSize = size; t.characters = chars; t.fills = solid(color);
  if (wrap) { t.resize(wrap, t.height); t.textAutoResize = 'HEIGHT'; }
  return t;
}

// Outline on the changed layer, a card beside the After frame, and an arrow from the card to the layer.
async function callout(fid, target, lines, why) {
  var top = topOf(target), tb = top.absoluteBoundingBox, b = target.absoluteBoundingBox, s = calloutScale(top);
  var l = layer(), g = bare('fix:' + fid);
  l.appendChild(g);

  var ring = figma.createRectangle();
  ring.x = b.x; ring.y = b.y; ring.resize(Math.max(b.width, 0.01), Math.max(b.height, 0.01));
  ring.fills = []; ring.strokes = solid(GREEN); ring.strokeWeight = 2 * s; ring.strokeAlign = 'OUTSIDE'; ring.cornerRadius = 3 * s;
  g.appendChild(ring);

  var card = figma.createFrame();
  card.name = 'card';
  card.layoutMode = 'VERTICAL'; card.primaryAxisSizingMode = 'AUTO'; card.counterAxisSizingMode = 'AUTO';
  card.paddingLeft = card.paddingRight = 12 * s; card.paddingTop = card.paddingBottom = 10 * s; card.itemSpacing = 4 * s;
  card.cornerRadius = 8 * s; card.fills = solid(WHITE); card.strokes = solid(GREEN); card.strokeWeight = 1.5 * s;
  card.appendChild(textNode(lines.join('\n'), BOLD, 13 * s, GREEN, 260 * s));
  if (why) card.appendChild(textNode(why, FONT, 12 * s, INK, 260 * s));
  card.x = tb.x + tb.width + 64 * s;
  var y = b.y + b.height / 2 - card.height / 2;
  l.children.map(function (n) { return n.name.indexOf('fix:') === 0 && n !== g ? n.findChild(function (k) { return k.name === 'card'; }) : null; })
    .filter(function (k) { return k && Math.abs(k.x - card.x) < 1; })
    .sort(function (p, q) { return p.y - q.y; })
    .forEach(function (k) { if (y < k.y + k.height + 10 * s && y + card.height + 10 * s > k.y) y = k.y + k.height + 10 * s; });
  card.y = y;
  g.appendChild(card);

  var x1 = card.x - 8 * s, y1 = card.y + card.height / 2, x2 = b.x + b.width + 8 * s, y2 = b.y + b.height / 2;
  var minX = Math.min(x1, x2), minY = Math.min(y1, y2);
  var arrow = figma.createVector();
  g.appendChild(arrow);
  await arrow.setVectorNetworkAsync({
    vertices: [{ x: x1 - minX, y: y1 - minY }, { x: x2 - minX, y: y2 - minY, strokeCap: 'ARROW_LINES' }],
    segments: [{ start: 0, end: 1 }], regions: []
  });
  arrow.x = minX; arrow.y = minY;
  arrow.fills = []; arrow.strokes = solid(GREEN); arrow.strokeWeight = 2 * s;
}

function removeOverlay(fid) {
  var l = figma.currentPage.findChild(isLayer);
  if (l) l.children.filter(function (n) { return fid ? n.name === 'fix:' + fid : n.name.indexOf('fix:') === 0; }).forEach(function (n) { n.remove(); });
}

// A fix leaves the list when the user keeps or reverts it. An After copy with no open fixes left has done its job.
function closeFix(f) {
  removeOverlay(f.fid);
  fixes = fixes.filter(function (x) { return x !== f; });
  if (f.after && !fixes.some(function (x) { return x.after === f.after; })) {
    var a = figma.currentPage.findChild(function (n) { return n.id === f.after; });
    if (a) a.remove();
  }
}
function findFix(fid) { return fixes.filter(function (x) { return x.fid === fid; })[0]; }

// Revert: put the value back in the After copy. The original was never changed.
async function revertFix(f) {
  var n = await figma.getNodeByIdAsync(f.id), keys = Object.keys(f.undo).reverse();
  for (var i = 0; n && i < keys.length; i++) await setValue(n, keys[i], f.undo[keys[i]]);
  closeFix(f);
}

// Keep: write the same values to the original layer. This is the only place the original design changes.
async function keepFix(f) {
  var n = f.orig ? await figma.getNodeByIdAsync(f.orig) : null;
  if (!n) throw new Error('The original layer for "' + f.layer + '" was not found. Revert this fix and run Fix again.');
  var keys = Object.keys(f.set), back = {};
  for (var i = 0; i < keys.length; i++) back[keys[i]] = await setValue(n, keys[i], f.set[keys[i]]);
  kept.push({ kid: f.fid, agent: f.agent, id: n.id, layer: n.name, text: f.text, changes: f.changes, back: back, at: Date.now() });
  closeFix(f);
}

// Put back: undo a kept change on the original.
async function putBack(kid) {
  var k = kept.filter(function (x) { return x.kid === kid; })[0];
  if (!k) return;
  var n = await figma.getNodeByIdAsync(k.id), keys = Object.keys(k.back).reverse();
  if (!n) throw new Error('That layer is no longer in the file.');
  for (var i = 0; i < keys.length; i++) await setValue(n, keys[i], k.back[keys[i]]);
  kept = kept.filter(function (x) { return x !== k; });
}

var ACTIONS = {
  keepFix: function (m) { var f = findFix(m.fid); return f && keepFix(f); },
  revertFix: function (m) { var f = findFix(m.fid); return f && revertFix(f); },
  keepAll: async function () { // one that fails must not stop the rest
    var list = fixes.slice(), failed = 0;
    for (var i = 0; i < list.length; i++) { try { await keepFix(list[i]); } catch (e) { failed++; } }
    if (failed) figma.notify('Figma Bridge: ' + failed + ' fixes could not be kept. They are still in the list.');
  },
  revertAll: async function () {
    figma.currentPage.children.filter(isAfter).forEach(function (n) { n.remove(); });
    removeOverlay();
    fixes = [];
  },
  putBack: function (m) { return putBack(m.kid); },
  clearKept: function () { kept = []; }
};

var DETAIL = ['name', 'type', 'visible', 'opacity', 'x', 'y', 'width', 'height', 'rotation', 'cornerRadius',
  'fills', 'strokes', 'strokeWeight', 'effects', 'layoutMode', 'itemSpacing', 'paddingLeft', 'paddingRight',
  'paddingTop', 'paddingBottom', 'primaryAxisAlignItems', 'counterAxisAlignItems', 'layoutSizingHorizontal',
  'layoutSizingVertical', 'constraints', 'characters', 'fontSize', 'fontName', 'lineHeight', 'letterSpacing',
  'textAlignHorizontal', 'description', 'fillStyleId', 'strokeStyleId', 'textStyleId', 'boundVariables'];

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
      if (main) o.mainComponent = { id: main.id, name: main.name, remote: main.remote }; // remote: it comes from a library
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

  notes: async function (c) {
    await notesReady;
    return notes.filter(function (n) { return !c.id || n.id === c.id; })
      .map(function (n) { return { id: n.id, layer: n.layer, text: n.text, agent: n.agent }; });
  },

  fix: async function (c) {
    var keys = c.set && typeof c.set === 'object' ? Object.keys(c.set) : [];
    if (!keys.length) throw new Error('fix needs "set", for example {"itemSpacing":16}');
    keys.forEach(function (k) { if (!WORDS[k]) throw new Error('cannot set "' + k + '". You can set: ' + Object.keys(WORDS).join(', ')); });
    var node = await onPage(c.id);
    await fontReady; await notesReady;
    var top = topOf(node), target, orig, after;
    if (isAfter(top)) { // the agent gave an id from inside an After copy: find the original the other way
      target = node; after = top;
      var origTop = await figma.getNodeByIdAsync(top.getPluginData('afterOf'));
      try { orig = origTop ? twin(top, node, origTop) : null; } catch (e) { orig = null; }
    } else {
      after = ensureAfter(top); target = twin(top, node, after); orig = node;
    }
    var undo = {}, lines = [];
    for (var i = 0; i < keys.length; i++) {
      var old = await setValue(target, keys[i], c.set[keys[i]]);
      undo[keys[i]] = old;
      lines.push(WORDS[keys[i]] + ' ' + shown(keys[i], old) + ' \u2192 ' + shown(keys[i], c.set[keys[i]]));
    }
    var fid = Date.now() + '-' + fixes.length, why = c.text ? String(c.text).slice(0, 300) : '';
    await callout(fid, target, lines, why);
    fixes.push({ fid: fid, agent: c.agent, id: target.id, layer: target.name, text: why, changes: lines, undo: undo,
      set: c.set, orig: orig ? orig.id : null, after: after.id });
    saveNotes();
    return { after: target.id, changed: lines };
  },

  clear: async function (c) {
    await notesReady;
    var before = notes.length; // fixes and the kept history are not touched here
    notes = c.all ? [] : notes.filter(function (n) { return n.agent !== c.agent; });
    saveNotes();
    var l = figma.currentPage.findChild(isLayer), cursors = 0;
    if (l) l.children.filter(function (n) { return c.all ? n.name.indexOf('cursor:') === 0 : n.name === 'cursor:' + c.agent; })
      .forEach(function (n) { cursors++; n.remove(); });
    return { notes: before - notes.length, cursors: cursors };
  }
};

// One command at a time: parallel agents must not interleave canvas edits.
var queue = Promise.resolve();
figma.ui.onmessage = function (msg) {
  if (msg.type === 'ready') { // the window asks for the settings from the last run
    showSelection();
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
  if (Object.prototype.hasOwnProperty.call(ACTIONS, msg.type)) { // buttons in the window, in the same queue as agent commands
    queue = queue.then(function () { return notesReady; }).then(function () { return ACTIONS[msg.type](msg); })
      .catch(function (e) { figma.notify('Figma Bridge: ' + ((e && e.message) || e)); })
      .then(saveNotes);
    return;
  }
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
