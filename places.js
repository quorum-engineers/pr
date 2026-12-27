// Where a job is: the Google Maps link on its address, the aerial picture of the plot, and the links
// to the companies that hold the buried services records (PUSWA) for that part of the country.
// Nothing is sent anywhere until a link is pressed, except the aerial picture, which asks Esri for
// the point the desk study found. The list of companies is in utilities.js.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./utilities'));
  else root.qprPlaces = factory(root.qprUtilities);
})(typeof self !== 'undefined' ? self : this, function (U) {
  'use strict';
  const FULL = /\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/i, OUT = /(?:,|\bLondon)\s*([A-Z]{1,2}\d{1,2}[A-Z]?)\s*$/i;
  const STREET = /\d.*\b(road|street|lane|avenue|close|drive|gardens?|terrace|square|place|crescent|way|court|mews|hill|grove|park|walk|row|rise|green)\b/i;

  // "PR390-26_12 Foo Road, London, N1 2AB" -> { text, postcode, area }. null when it is not an address.
  function placeOf(title, postcode) {
    const text = String(title || '').replace(/^\s*(PR|PM)\d+(-\d\d)?[\s_–-]*/i, '').replace(/\s+/g, ' ').trim();
    const m = FULL.exec(postcode || '') || FULL.exec(text), o = m || OUT.exec(text);
    const area = o ? o[1].toUpperCase().match(/^[A-Z]+/)[0] : '';
    // Letters that are not a postcode area ("Block B2") do not make an address.
    const known = !!(area && U.areas[area]);
    if (!known && !STREET.test(text)) return null;
    const pc = m && known ? (m[1] + ' ' + m[2]).toUpperCase() : '';
    const full = pc && !FULL.test(text) ? (text ? text + ', ' : '') + pc : text;
    return { text: full, postcode: pc, area: known ? area : '' };
  }
  const mapUrl = q => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q);

  // The companies for a postcode area, by kind. Split areas list every company, the main one first.
  function utilitiesFor(area) {
    const a = U.areas[area]; if (!a) return [];
    const by = id => U.providers.find(p => p.id === id);
    const extra = U.providers.filter(p => p.areas && (p.areas === 'all' || p.areas.includes(area)));
    return [
      ['All in one search', U.providers.filter(p => p.type === 'all')],
      ['Water and sewers', (a.water || []).map(by)],
      ['Electricity', (a.electric || []).map(by)],
      ['Gas', (a.gas || []).map(by)],
      ['Telecoms', U.providers.filter(p => p.type === 'telecom')],
      ['Also check', extra]
    ].map(g => ({ kind: g[0], list: g[1].filter(Boolean) })).filter(g => g.list.length);
  }

  // The aerial picture: about 120 m by 80 m around the point, north up.
  function aerialUrl(lat, lon) {
    if (!(lat > 49 && lat < 61.5 && lon > -9 && lon < 2.5)) return '';
    // Web map metres, which are stretched by 1/cos(latitude), so the picture itself is not. The
    // service answers with an error above about 600 x 400.
    const R = 6378137, k = 1 / Math.cos(lat * Math.PI / 180), w = 60 * k, h = 40 * k;
    const x = R * lon * Math.PI / 180, y = R * Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
    return 'https://services.arcgisonline.com/arcgis/rest/services/World_Imagery/MapServer/export?bbox=' + [x - w, y - h, x + w, y + h].map(v => v.toFixed(1)).join(',') + '&bboxSR=3857&imageSR=3857&size=600,400&format=jpg&f=image';
  }

  // ----- drawing (el is the page's own helper) -----
  const out = (el, url, text, cls, title) => el('a', { href: url, target: '_blank', rel: 'noopener noreferrer', cls, title, text });
  // The buttons under an address: Google Maps, and the utility records for the area.
  function tools(el, title, postcode, btn) {
    const p = placeOf(title, postcode); if (!p) return null;
    const cls = btn || 'btn';
    const row = el('div', { cls: 'place' }, [out(el, mapUrl(p.text), 'Google Maps', cls, 'Open ' + p.text + ' in Google Maps')]);
    if (!p.area) return row;
    const groups = utilitiesFor(p.area), split = ['water', 'electric', 'gas'].some(k => (U.areas[p.area][k] || []).length > 1);
    const list = el('div', { cls: 'utils', hidden: '' }, [
      el('div', { cls: 'muted', text: 'Buried services records for ' + (p.postcode || p.area) + '. Each link opens the company\'s own page, where the plans are asked for.' + (split ? ' More than one company covers parts of ' + p.area + ': the first is the most likely.' : '') }),
      el('dl', null, groups.flatMap(g => [el('dt', { text: g.kind }), el('dd', null, g.list.map(x => el('div', null, [out(el, x.url, x.name), x.how ? el('span', { cls: 'muted', text: ' ' + x.how }) : null])))]))
    ]);
    const b = el('button', { cls, type: 'button', 'aria-expanded': 'false', text: 'Utility records' });
    b.addEventListener('click', () => { list.hidden = !list.hidden; b.setAttribute('aria-expanded', String(!list.hidden)); });
    row.appendChild(b); row.appendChild(list);
    return row;
  }
  // The plot from above, for the desk study. Pressing it opens Google Maps at the same point.
  function picture(el, loc) {
    const url = loc && aerialUrl(loc.lat, loc.lon); if (!url) return null;
    const img = el('img', { src: url, width: '600', height: '400', loading: 'lazy', referrerpolicy: 'no-referrer', alt: 'Aerial picture of the site and its surroundings, about 120 m across' });
    const a = el('a', { href: mapUrl(loc.lat + ',' + loc.lon), target: '_blank', rel: 'noopener noreferrer', title: 'Open this point in Google Maps' }, [img]);
    const note = el('figcaption', { cls: 'muted', text: 'About 120 m across, north up. ' + (loc.exact ? '' : 'Centred on the postcode, not the plot. ') + 'Imagery: Esri, Maxar, Earthstar Geographics. Press it for Google Maps.' });
    img.addEventListener('error', () => { a.remove(); note.textContent = 'The aerial picture could not be loaded.'; });
    return el('figure', { cls: 'plot' }, [a, note]);
  }

  return { placeOf, mapUrl, utilitiesFor, aerialUrl, tools, picture };
});
