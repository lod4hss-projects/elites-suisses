/* Small D3 chart helpers (D3 v7). */
window.ES = window.ES || {};
ES.charts = {};

const C = {
  men: '#35516c', women: '#c2559f', unknown: '#b9c2cc',
  series: ['#25415d', '#d6002b', '#37b5b8', '#c2559f', '#426f9a', '#e0a100'],
};
ES.colors = C;

function frame(el, { height = 360, margin = { top: 20, right: 20, bottom: 40, left: 52 } } = {}) {
  el.innerHTML = '';
  const width = Math.max(320, el.clientWidth || 800);
  const svg = d3.select(el).append('svg').attr('viewBox', `0 0 ${width} ${height}`).attr('role', 'img');
  const w = width - margin.left - margin.right, h = height - margin.top - margin.bottom;
  const g = svg.append('g').attr('transform', `translate(${margin.left},${margin.top})`);
  return { svg, g, w, h, width, height };
}

/* Stacked vertical bars.
   data: [{key, values:{men:n, women:n, unknown:n}}], keys: ['men','women',...], opts.percent */
ES.charts.stacked = function (el, data, keys, opts = {}) {
  const { g, w, h } = frame(el, opts);
  const pct = !!opts.percent;
  const rows = data.map(d => {
    const tot = (opts.totalKeys || keys).reduce((s, k) => s + (d.values[k] || 0), 0) || 1;
    const r = { key: d.key, _tot: tot };
    keys.forEach(k => r[k] = pct ? (d.values[k] || 0) / tot * 100 : (d.values[k] || 0));
    return r;
  });
  const x = d3.scaleBand().domain(rows.map(r => r.key)).range([0, w]).padding(0.28);
  const max = pct ? d3.max(rows, r => keys.reduce((s, k) => s + r[k], 0)) || 1 : d3.max(rows, r => keys.reduce((s, k) => s + r[k], 0)) || 1;
  const y = d3.scaleLinear().domain([0, max]).nice().range([h, 0]);
  g.append('g').attr('class', 'grid').call(d3.axisLeft(y).ticks(5).tickSize(-w).tickFormat(''));
  g.append('g').attr('class', 'axis').attr('transform', `translate(0,${h})`).call(d3.axisBottom(x).tickSizeOuter(0));
  g.append('g').attr('class', 'axis').call(d3.axisLeft(y).ticks(5).tickFormat(v => pct ? v + ' %' : ES.fmt(v)));
  const stack = d3.stack().keys(keys)(rows);
  g.selectAll('g.layer').data(stack).join('g').attr('class', 'layer').attr('fill', s => opts.colors?.[s.key] || C[s.key] || C.series[0])
    .selectAll('rect').data(s => s.map(v => Object.assign(v, { k: s.key }))).join('rect')
    .attr('x', v => x(v.data.key)).attr('width', x.bandwidth())
    .attr('y', h).attr('height', 0).attr('rx', 2)
    .on('mousemove', (ev, v) => {
      const r = v.data, lines = [v.k].map(k => {
        const abs = pct ? Math.round(r[k] * r._tot / 100) : r[k];
        return `${opts.labels?.[k] || k}: <b>${ES.fmt(abs)}</b> (${(abs / r._tot * 100).toFixed(1)} %)`;
      });
      ES.tip.show(`<b>${r.key}</b><br>${lines.join('<br>')}${opts.href ? ' ↗' : ''}`, ev);
    })
    .on('mouseleave', () => ES.tip.hide())
    .classed('clickable', !!opts.href)
    .on('click', (ev, v) => { const u = opts.href && opts.href(v.data.key, v.k); if (u) { ES.tip.hide(); location.href = u; } })
    .transition().duration(600)
    .attr('y', v => y(v[1])).attr('height', v => Math.max(0, y(v[0]) - y(v[1])));
  if (!pct && opts.totals !== false) {
    g.selectAll('text.tot').data(rows).join('text').attr('class', 'tot')
      .attr('x', r => x(r.key) + x.bandwidth() / 2).attr('y', r => y(keys.reduce((s, k) => s + r[k], 0)) - 6)
      .attr('text-anchor', 'middle').attr('font-size', 11).attr('fill', '#5d6168').text(r => ES.fmt(keys.reduce((s, k) => s + r[k], 0)));
  }
};

/* Multi-line chart. series: [{name, color, points:[{x, y, tip}]}] */
ES.charts.lines = function (el, series, opts = {}) {
  const { g, w, h } = frame(el, opts);
  const all = series.flatMap(s => s.points);
  const x = d3.scaleLinear().domain(d3.extent(all, p => p.x)).range([0, w]);
  const y = d3.scaleLinear().domain([0, opts.yMax ?? (d3.max(all, p => p.y) || 1)]).nice().range([h, 0]);
  g.append('g').attr('class', 'grid').call(d3.axisLeft(y).ticks(5).tickSize(-w).tickFormat(''));
  g.append('g').attr('class', 'axis').attr('transform', `translate(0,${h})`).call(d3.axisBottom(x).tickFormat(d3.format('d')).ticks(Math.min(10, w / 70)));
  g.append('g').attr('class', 'axis').call(d3.axisLeft(y).ticks(5).tickFormat(opts.yFormat || (v => ES.fmt(v))));
  if (opts.marker) {
    const mx = x(opts.marker.x);
    g.append('line').attr('x1', mx).attr('x2', mx).attr('y1', 0).attr('y2', h).attr('stroke', '#d6002b').attr('stroke-dasharray', '4 4').attr('opacity', .6);
    g.append('text').attr('x', mx + 6).attr('y', 12).attr('font-size', 11).attr('fill', '#d6002b').text(opts.marker.label);
  }
  const line = d3.line().x(p => x(p.x)).y(p => y(p.y)).curve(d3.curveMonotoneX);
  series.forEach(s => {
    const path = g.append('path').datum(s.points).attr('fill', 'none').attr('stroke', s.color).attr('stroke-width', 2.5).attr('d', line);
    const len = path.node().getTotalLength();
    path.attr('stroke-dasharray', `${len} ${len}`).attr('stroke-dashoffset', len).transition().duration(900).attr('stroke-dashoffset', 0);
    g.selectAll(null).data(s.points).join('circle').attr('cx', p => x(p.x)).attr('cy', p => y(p.y)).attr('r', 4)
      .attr('fill', '#fff').attr('stroke', s.color).attr('stroke-width', 2)
      .on('mousemove', (ev, p) => ES.tip.show(`<b>${s.name}</b> · ${p.x}<br>${p.tip ?? p.y}`, ev))
      .on('mouseleave', () => ES.tip.hide())
      .classed('clickable', p => !!p.href)
      .on('click', (ev, p) => { if (p.href) { ES.tip.hide(); location.href = p.href; } });
  });
};

/* Horizontal bars. data: [{label, value, href?}] */
ES.charts.hbar = function (el, data, opts = {}) {
  const rowH = 26;
  const height = data.length * rowH + 30;
  const left = Math.min(320, Math.max(120, (el.clientWidth || 800) * 0.36));
  const { g, w, h } = frame(el, { height, margin: { top: 6, right: 56, bottom: 24, left } });
  const y = d3.scaleBand().domain(data.map((d, i) => i)).range([0, h]).padding(0.22);
  const x = d3.scaleLinear().domain([0, d3.max(data, d => d.value) || 1]).nice().range([0, w]);
  g.append('g').attr('class', 'grid').attr('transform', `translate(0,${h})`).call(d3.axisBottom(x).ticks(5).tickSize(-h).tickFormat(''));
  g.append('g').attr('class', 'axis').attr('transform', `translate(0,${h})`).call(d3.axisBottom(x).ticks(5).tickFormat(v => ES.fmt(v)));
  const maxChars = Math.floor(left / 6.6);
  g.selectAll('text.lbl').data(data).join('text').attr('class', 'lbl')
    .attr('x', -8).attr('y', (d, i) => y(i) + y.bandwidth() / 2).attr('dy', '.35em').attr('text-anchor', 'end')
    .attr('font-size', 12.5).attr('fill', '#1b1b1b')
    .text(d => d.label.length > maxChars ? d.label.slice(0, maxChars - 1) + '…' : d.label)
    .classed('clickable', d => !!d.href).on('click', (ev, d) => { if (d.href) location.href = d.href; })
    .append('title').text(d => d.label);
  const bars = g.selectAll('rect').data(data).join('rect')
    .attr('x', 0).attr('y', (d, i) => y(i)).attr('height', y.bandwidth()).attr('rx', 3)
    .attr('fill', (d, i) => opts.color || (i < 3 ? '#25415d' : '#426f9a')).attr('width', 0)
    .classed('clickable', d => !!d.href)
    .on('click', (ev, d) => { if (d.href) location.href = d.href; })
    .on('mousemove', (ev, d) => ES.tip.show(`<b>${ES.esc(d.label)}</b><br>${ES.fmt(d.value)}`, ev))
    .on('mouseleave', () => ES.tip.hide());
  bars.transition().duration(600).attr('width', d => x(d.value));
  g.selectAll('text.val').data(data).join('text').attr('class', 'val')
    .attr('x', d => x(d.value) + 6).attr('y', (d, i) => y(i) + y.bandwidth() / 2).attr('dy', '.35em')
    .attr('font-size', 11.5).attr('fill', '#5d6168').text(d => ES.fmt(d.value));
};

/* Network. opts.arrows draws arrows from a to b, except for links with undirected. links: [{a, b, n, color?, kind?, undirected?}], nodes: [{id, label, href}]. Zoom with the wheel while holding Ctrl/Cmd, or with two fingers. */
ES.charts.network = function (el, nodes, links, opts = {}) {   /* a link may also have dash, a stroke-dasharray */
  const { svg, g, w, h } = frame(el, { height: opts.height || Math.max(400, Math.min(620, el.clientWidth * .7)), margin: { top: 0, right: 0, bottom: 0, left: 0 } });
  svg.style('overflow', 'hidden');
  const ns = nodes.map(d => ({ ...d, degree: 0 })), by = new Map(ns.map(d => [d.id, d]));
  const ls = links.map(l => ({ ...l, source: by.get(l.a), target: by.get(l.b) }));
  ls.forEach(l => { l.source.degree++; l.target.degree++; });
  const r = d => 3 + 1.6 * Math.sqrt(d.degree);
  const sim = d3.forceSimulation(ns)
    .force('link', d3.forceLink(ls).distance(26).strength(.6))
    .force('charge', d3.forceManyBody().strength(-38).distanceMax(220))
    .force('x', d3.forceX(w / 2).strength(.06 * Math.min(1, h / w))).force('y', d3.forceY(h / 2).strength(.06))
    .force('collide', d3.forceCollide(d => r(d) + 2)).stop();
  sim.tick(250);
  /* fit the layout into the frame */
  const [x0, x1] = d3.extent(ns, d => d.x), [y0, y1] = d3.extent(ns, d => d.y);
  const k = Math.min(1.6, (w - 60) / (x1 - x0 || 1), (h - 60) / (y1 - y0 || 1));
  const fit = d3.zoomIdentity.translate(w / 2 - k * (x0 + x1) / 2, h / 2 - k * (y0 + y1) / 2).scale(k);
  const view = g.append('g');
  if (opts.arrows) svg.append('defs').append('marker').attr('id', el.id + 'Arrow').attr('viewBox', '0 0 8 8').attr('refX', 8).attr('refY', 4)
    .attr('markerWidth', 7).attr('markerHeight', 7).attr('markerUnits', 'userSpaceOnUse').attr('orient', 'auto').append('path').attr('d', 'M0 0 8 4 0 8z').attr('fill', '#7d90a3');
  /* an arrow ends at the edge of the circle */
  const back = l => opts.arrows && !l.undirected ? Math.min(.6, (r(l.target) + 1) / (Math.hypot(l.source.x - l.target.x, l.source.y - l.target.y) || 1)) : 0;
  const line = view.selectAll('line').data(ls).join('line').attr('stroke', l => l.color || '#9fb0c0').attr('stroke-opacity', .6).attr('stroke-dasharray', l => l.dash || null)
    .attr('stroke-width', l => Math.min(8, .8 + Math.sqrt(l.n) * .7))
    .attr('x1', l => l.source.x).attr('y1', l => l.source.y)
    .attr('x2', l => l.target.x + (l.source.x - l.target.x) * back(l)).attr('y2', l => l.target.y + (l.source.y - l.target.y) * back(l));
  if (opts.arrows) line.attr('marker-end', l => l.undirected ? null : `url(#${el.id}Arrow)`);
  line.on('mousemove', (ev, l) => ES.tip.show(`<b>${ES.esc(l.source.label)}</b> ${opts.arrows && !l.undirected ? '→' : '–'} <b>${ES.esc(l.target.label)}</b>${l.kind ? `<br>${ES.esc(l.kind)}` : opts.unit ? `<br>${ES.fmt(l.n)} ${opts.unit}` : ''}`, ev))
    .on('mouseleave', () => ES.tip.hide());
  /* neighbours of each person, so that hovering stays quick in large networks */
  const nb = new Map(ns.map(d => [d, new Set([d])]));
  ls.forEach(l => { nb.get(l.source).add(l.target); nb.get(l.target).add(l.source); });
  const near = (a, b) => nb.get(a).has(b);
  const dot = view.selectAll('circle').data(ns).join('circle').attr('class', 'clickable').attr('r', r).attr('cx', d => d.x).attr('cy', d => d.y)
    .attr('fill', '#25415d').attr('stroke', '#fff').attr('stroke-width', 1)
    .on('click', (ev, d) => { location.href = d.href; })
    .on('mouseenter', (ev, d) => { dot.attr('opacity', o => near(d, o) ? 1 : .2); line.attr('opacity', l => l.source === d || l.target === d ? 1 : .15); })
    .on('mousemove', (ev, d) => ES.tip.show(`<b>${ES.esc(d.label)}</b><br>${ls.filter(l => l.source === d || l.target === d).sort((a, b) => b.n - a.n).slice(0, 8)
      .map(l => (opts.arrows && !l.undirected ? (l.source === d ? '→ ' : '← ') : '') + ES.esc((l.source === d ? l.target : l.source).label) + (l.kind ? ` (${ES.esc(l.kind)})` : opts.unit ? ` (${ES.fmt(l.n)})` : '')).join('<br>')}`, ev))
    .on('mouseleave', () => { ES.tip.hide(); dot.attr('opacity', 1); line.attr('opacity', 1); });
  /* names of the best connected persons, as far as they do not overlap */
  const label = view.append('g').attr('pointer-events', 'none');
  const place = (t) => {
    const taken = [], size = 11 / t.k;
    const shown = [...ns].sort((a, b) => b.degree - a.degree).filter(d => {
      const W = d.label.length * size * .55, b = [d.x + r(d), d.y - size / 2, d.x + r(d) + W + size, d.y + size];
      const X = t.applyX(d.x), Y = t.applyY(d.y);
      if (X < 0 || Y < 0 || X > w || Y > h || taken.some(q => b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1])) return false;
      taken.push(b); return taken.length <= 45;
    });
    label.selectAll('text').data(shown, d => d.id).join('text').attr('x', d => d.x + r(d) + 2 / t.k).attr('y', d => d.y).attr('dy', '.35em')
      .attr('font-size', size).attr('fill', '#1b1b1b').attr('stroke', '#fff').attr('stroke-width', 3 / t.k).attr('paint-order', 'stroke').text(d => d.label);
  };
  const zoom = d3.zoom().scaleExtent([Math.min(.3, k), 8]).filter(ev => ev.type === 'wheel' ? ev.ctrlKey || ev.metaKey : ev.type === 'touchstart' ? ev.touches.length > 1 : !ev.button)
    .on('zoom', ev => { view.attr('transform', ev.transform); }).on('end', ev => place(ev.transform));
  svg.call(zoom).call(zoom.transform, fit).style('touch-action', 'pan-y');
  place(fit);
  return { zoomBy: (f) => svg.transition().duration(250).call(zoom.scaleBy, f) };
};

/* Redraw on resize (debounced). */
ES.onResize = function (fn) {
  let last = innerWidth;
  addEventListener('resize', ES.debounce(() => { if (Math.abs(innerWidth - last) > 30) { last = innerWidth; fn(); } }, 250));
};
