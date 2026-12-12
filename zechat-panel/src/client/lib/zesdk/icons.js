// zesdk/icons.js — one icon set for every Ze-family app.
//
// Kawaii-but-professional: the silhouettes stay the proven, legible Feather
// geometry so a 16 px control icon still reads instantly, and the softness
// comes from three system-wide rules instead of from cartooning each glyph:
//
//   1. rounder corners than Feather (rx bumped on every box-like shape),
//   2. a slightly lighter stroke (1.75) with round caps and joins,
//   3. a two-tone "plump" fill: the body shape is repeated underneath the
//      stroke as a soft currentColor wash.
//
// Everything paints with currentColor, so an icon recolors with the theme —
// and with the semantic colour families in app.css — for free.
//
// Each entry is `{ tint, art }`: `tint` is the fill-only wash (omitted for
// icons that are pure line work, where a wash would only muddy them) and
// `art` is the stroked drawing. The eight `welcome-*` icons render at 27 px
// on the empty-chat chips, which is large enough to carry an actual face —
// those are the only ones that get eyes and blush.

const A =
  'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"';

/** Filled dot, used for kawaii eyes and for "no value here" markers. */
const dot = (cx, cy, r = 1) =>
  `<circle cx="${cx}" cy="${cy}" r="${r}" fill="currentColor" stroke="none"/>`;
/** Blush: a soft cheek, always fainter than the body wash. */
const blush = (cx, cy) =>
  `<ellipse cx="${cx}" cy="${cy}" rx="1.5" ry="1" fill="currentColor" fill-opacity="0.28" stroke="none"/>`;
/** The gentle upward curve every kawaii face in this set smiles with. */
const smile = (cx, cy, w = 2.4) =>
  `<path d="M${cx - w / 2} ${cy}q${w / 2} ${w / 2.2} ${w} 0"/>`;

const ICONS = {
  search: {
    tint: '<circle cx="11" cy="11" r="8"/>',
    art: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
  },
  "arrow-right": {
    art: '<line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/>',
  },
  bell: {
    tint: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9z"/>',
    art: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>',
  },
  plus: { art: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>' },
  minus: { art: '<line x1="5" y1="12" x2="19" y2="12"/>' },
  x: { art: '<line x1="17.5" y1="6.5" x2="6.5" y2="17.5"/><line x1="6.5" y1="6.5" x2="17.5" y2="17.5"/>' },
  check: { art: '<polyline points="20 6.5 9.5 17 4 11.5"/>' },
  edit: {
    tint: '<path d="M16.5 3.5a2.6 2.6 0 0 1 3.7 3.7L8 19.4l-4.6 1.2 1.2-4.6z"/>',
    art: '<path d="M12.5 20.5H21"/><path d="M16.5 3.5a2.6 2.6 0 0 1 3.7 3.7L8 19.4l-4.6 1.2 1.2-4.6z"/>',
  },
  trash: {
    tint: '<path d="M5.5 7h13v12.5a2.5 2.5 0 0 1-2.5 2.5H8a2.5 2.5 0 0 1-2.5-2.5z"/>',
    art: '<path d="M3.5 6.5h17"/><path d="M18.5 6.5v13a2.5 2.5 0 0 1-2.5 2.5H8a2.5 2.5 0 0 1-2.5-2.5v-13m3.5 0V5a2.5 2.5 0 0 1 2.5-2.5h1a2.5 2.5 0 0 1 2.5 2.5v1.5"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/>',
  },
  save: {
    tint: '<path d="M19 21.5H5A2.5 2.5 0 0 1 2.5 19V5A2.5 2.5 0 0 1 5 2.5h11l5.5 5.5V19a2.5 2.5 0 0 1-2.5 2.5z"/>',
    art: '<path d="M19 21.5H5A2.5 2.5 0 0 1 2.5 19V5A2.5 2.5 0 0 1 5 2.5h11l5.5 5.5V19a2.5 2.5 0 0 1-2.5 2.5z"/><path d="M17 21.5v-8H7v8"/><path d="M7 2.5V8h8"/>',
  },
  settings: {
    tint: '<circle cx="12" cy="12" r="9"/>',
    art: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.5a2 2 0 0 1 2 2v.6a1.7 1.7 0 0 0 2.6 1.4l.5-.3a2 2 0 0 1 2.7 2.7l-.3.5a1.7 1.7 0 0 0 1.4 2.6h.6a2 2 0 0 1 0 4h-.6a1.7 1.7 0 0 0-1.4 2.6l.3.5a2 2 0 0 1-2.7 2.7l-.5-.3a1.7 1.7 0 0 0-2.6 1.4v.6a2 2 0 0 1-4 0v-.6a1.7 1.7 0 0 0-2.6-1.4l-.5.3a2 2 0 0 1-2.7-2.7l.3-.5A1.7 1.7 0 0 0 4.1 16h-.6a2 2 0 0 1 0-4h.6a1.7 1.7 0 0 0 1.4-2.6l-.3-.5a2 2 0 0 1 2.7-2.7l.5.3A1.7 1.7 0 0 0 10 5.1v-.6a2 2 0 0 1 2-2z"/>',
  },
  refresh: {
    art: '<polyline points="22 4 22 10 16 10"/><polyline points="2 20 2 14 8 14"/><path d="M4.6 9.5a8.5 8.5 0 0 1 14-3.2L22 10M2 14l3.4 3.7a8.5 8.5 0 0 0 14-3.2"/>',
  },
  play: {
    tint: '<path d="M7 4.6a1.6 1.6 0 0 1 2.4-1.4l9.3 7.4a1.6 1.6 0 0 1 0 2.8L9.4 20.8A1.6 1.6 0 0 1 7 19.4z"/>',
    art: '<path d="M7 4.6a1.6 1.6 0 0 1 2.4-1.4l9.3 7.4a1.6 1.6 0 0 1 0 2.8L9.4 20.8A1.6 1.6 0 0 1 7 19.4z"/>',
  },
  stop: {
    tint: '<rect x="5" y="5" width="14" height="14" rx="4"/>',
    art: '<rect x="5" y="5" width="14" height="14" rx="4"/>',
  },
  "chevron-up": { art: '<polyline points="18 15 12 9.5 6 15"/>' },
  "chevron-down": { art: '<polyline points="6 9 12 14.5 18 9"/>' },
  "chevron-left": { art: '<polyline points="15 18 9.5 12 15 6"/>' },
  "chevron-right": { art: '<polyline points="9 18 14.5 12 9 6"/>' },
  "panel-left": {
    tint: '<rect x="3" y="3.5" width="6" height="17" rx="2.5"/>',
    art: '<rect x="3" y="3.5" width="18" height="17" rx="4"/><line x1="9" y1="3.5" x2="9" y2="20.5"/>',
  },
  "panel-right": {
    tint: '<rect x="15" y="3.5" width="6" height="17" rx="2.5"/>',
    art: '<rect x="3" y="3.5" width="18" height="17" rx="4"/><line x1="15" y1="3.5" x2="15" y2="20.5"/>',
  },
  calendar: {
    tint: '<path d="M3 10h18v9.5a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 19.5z"/>',
    art: '<rect x="3" y="4.5" width="18" height="17.5" rx="4"/><line x1="16" y1="2.5" x2="16" y2="6.5"/><line x1="8" y1="2.5" x2="8" y2="6.5"/><line x1="3" y1="10" x2="21" y2="10"/>',
  },
  graph: {
    tint: '<circle cx="12" cy="5" r="2.6"/><circle cx="5" cy="19" r="2.6"/><circle cx="19" cy="19" r="2.6"/>',
    art: '<line x1="10.6" y1="7.3" x2="6.4" y2="16.7"/><line x1="13.4" y1="7.3" x2="17.6" y2="16.7"/><circle cx="12" cy="5" r="2.6"/><circle cx="5" cy="19" r="2.6"/><circle cx="19" cy="19" r="2.6"/>',
  },
  document: {
    tint: '<path d="M14 2.5H6.5A2.5 2.5 0 0 0 4 5v14a2.5 2.5 0 0 0 2.5 2.5h11A2.5 2.5 0 0 0 20 19V8.5z"/>',
    art: '<path d="M14 2.5H6.5A2.5 2.5 0 0 0 4 5v14a2.5 2.5 0 0 0 2.5 2.5h11A2.5 2.5 0 0 0 20 19V8.5z"/><path d="M14 2.5V8.5H20"/>',
  },
  "file-text": {
    tint: '<path d="M14 2.5H6.5A2.5 2.5 0 0 0 4 5v14a2.5 2.5 0 0 0 2.5 2.5h11A2.5 2.5 0 0 0 20 19V8.5z"/>',
    art: '<path d="M14 2.5H6.5A2.5 2.5 0 0 0 4 5v14a2.5 2.5 0 0 0 2.5 2.5h11A2.5 2.5 0 0 0 20 19V8.5z"/><path d="M14 2.5V8.5H20"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="14" y2="17"/>',
  },
  folder: {
    tint: '<path d="M2.5 6.5A2.5 2.5 0 0 1 5 4h4l2 3h8a2.5 2.5 0 0 1 2.5 2.5V19a2.5 2.5 0 0 1-2.5 2.5H5A2.5 2.5 0 0 1 2.5 19z"/>',
    art: '<path d="M2.5 6.5A2.5 2.5 0 0 1 5 4h4l2 3h8a2.5 2.5 0 0 1 2.5 2.5V19a2.5 2.5 0 0 1-2.5 2.5H5A2.5 2.5 0 0 1 2.5 19z"/>',
  },
  code: { art: '<polyline points="15.5 18 21.5 12 15.5 6"/><polyline points="8.5 6 2.5 12 8.5 18"/>' },
  checklist: {
    art: '<line x1="8.5" y1="6" x2="20.5" y2="6"/><line x1="8.5" y1="12" x2="20.5" y2="12"/><line x1="8.5" y1="18" x2="20.5" y2="18"/>' + dot(4, 6, 1.3) + dot(4, 12, 1.3) + dot(4, 18, 1.3),
  },
  more: { art: dot(12, 12, 1.5) + dot(18.5, 12, 1.5) + dot(5.5, 12, 1.5) },
  "more-vertical": { art: dot(12, 12, 1.5) + dot(12, 5.5, 1.5) + dot(12, 18.5, 1.5) },
  alert: {
    tint: '<path d="M10.3 4.1 2.3 17.6A2 2 0 0 0 4 20.6h16a2 2 0 0 0 1.7-3L13.7 4.1a2 2 0 0 0-3.4 0z"/>',
    art: '<path d="M10.3 4.1 2.3 17.6A2 2 0 0 0 4 20.6h16a2 2 0 0 0 1.7-3L13.7 4.1a2 2 0 0 0-3.4 0z"/><line x1="12" y1="9.5" x2="12" y2="13.5"/>' + dot(12, 17, 1.05),
  },
  info: {
    tint: '<circle cx="12" cy="12" r="9.5"/>',
    art: '<circle cx="12" cy="12" r="9.5"/><line x1="12" y1="16.5" x2="12" y2="11.5"/>' + dot(12, 8, 1.05),
  },
  help: {
    tint: '<circle cx="12" cy="12" r="9.5"/>',
    art: '<circle cx="12" cy="12" r="9.5"/><path d="M9.2 9.4a2.9 2.9 0 0 1 5.7.6c0 2-2.9 2.6-2.9 4.2"/>' + dot(12, 17.2, 1.05),
  },
  sun: {
    tint: '<circle cx="12" cy="12" r="5"/>',
    art: '<circle cx="12" cy="12" r="5"/><line x1="12" y1="1.6" x2="12" y2="3.4"/><line x1="12" y1="20.6" x2="12" y2="22.4"/><line x1="4.6" y1="4.6" x2="5.9" y2="5.9"/><line x1="18.1" y1="18.1" x2="19.4" y2="19.4"/><line x1="1.6" y1="12" x2="3.4" y2="12"/><line x1="20.6" y1="12" x2="22.4" y2="12"/><line x1="4.6" y1="19.4" x2="5.9" y2="18.1"/><line x1="18.1" y1="5.9" x2="19.4" y2="4.6"/>',
  },
  moon: {
    tint: '<path d="M20.8 13.2A9 9 0 1 1 10.8 3.2a7 7 0 0 0 10 10z"/>',
    art: '<path d="M20.8 13.2A9 9 0 1 1 10.8 3.2a7 7 0 0 0 10 10z"/>',
  },
  terminal: {
    tint: '<rect x="2" y="3.5" width="20" height="17" rx="4"/>',
    art: '<rect x="2" y="3.5" width="20" height="17" rx="4"/><polyline points="7 9.5 10 12 7 14.5"/><line x1="13" y1="15" x2="17" y2="15"/>',
  },
  layers: {
    tint: '<path d="M12 2.6 2.6 7 12 11.4 21.4 7z"/>',
    art: '<path d="M12 2.6 2.6 7 12 11.4 21.4 7z"/><polyline points="2.6 16.6 12 21 21.4 16.6"/><polyline points="2.6 11.8 12 16.2 21.4 11.8"/>',
  },
  dashboard: {
    tint: '<rect x="3" y="3" width="7.5" height="9" rx="2.5"/><rect x="13.5" y="12" width="7.5" height="9" rx="2.5"/>',
    art: '<rect x="3" y="3" width="7.5" height="9" rx="2.5"/><rect x="13.5" y="3" width="7.5" height="5.5" rx="2"/><rect x="13.5" y="12" width="7.5" height="9" rx="2.5"/><rect x="3" y="15.5" width="7.5" height="5.5" rx="2"/>',
  },
  filter: {
    tint: '<path d="M3.4 4.4A1 1 0 0 1 4.2 3h15.6a1 1 0 0 1 .8 1.6L14.5 12.4V19a1 1 0 0 1-1.4.9l-2.6-1.2a1 1 0 0 1-.6-.9v-5.4z"/>',
    art: '<path d="M3.4 4.4A1 1 0 0 1 4.2 3h15.6a1 1 0 0 1 .8 1.6L14.5 12.4V19a1 1 0 0 1-1.4.9l-2.6-1.2a1 1 0 0 1-.6-.9v-5.4z"/>',
  },
  copy: {
    tint: '<rect x="9" y="9" width="12.5" height="12.5" rx="3.5"/>',
    art: '<rect x="9" y="9" width="12.5" height="12.5" rx="3.5"/><path d="M5.5 15H5a2.5 2.5 0 0 1-2.5-2.5V5A2.5 2.5 0 0 1 5 2.5h7.5A2.5 2.5 0 0 1 15 5v.5"/>',
  },
  external: {
    art: '<path d="M18 13.5V19a2.5 2.5 0 0 1-2.5 2.5H5A2.5 2.5 0 0 1 2.5 19V8.5A2.5 2.5 0 0 1 5 6h5.5"/><polyline points="15 3 21 3 21 9"/><line x1="10.5" y1="13.5" x2="21" y2="3"/>',
  },
  maximize: {
    art: '<polyline points="15 3.5 20.5 3.5 20.5 9"/><polyline points="9 20.5 3.5 20.5 3.5 15"/><line x1="20.5" y1="3.5" x2="14" y2="10"/><line x1="3.5" y1="20.5" x2="10" y2="14"/>',
  },
  minimize: {
    art: '<polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="20.5" y2="3.5"/><line x1="3.5" y1="20.5" x2="10" y2="14"/>',
  },
  workspace: {
    tint: '<path d="M12 2.6 2.6 7 12 11.4 21.4 7z"/>',
    art: '<path d="M12 2.6 2.6 7 12 11.4 21.4 7z"/><polyline points="2.6 16.6 12 21 21.4 16.6"/><polyline points="2.6 11.8 12 16.2 21.4 11.8"/>',
  },
  shield: {
    tint: '<path d="M12 21.6c-4.7-2.3-7.5-5.6-7.5-9.6V5.3L12 2.5l7.5 2.8V12c0 4-2.8 7.3-7.5 9.6z"/>',
    art: '<path d="M12 21.6c-4.7-2.3-7.5-5.6-7.5-9.6V5.3L12 2.5l7.5 2.8V12c0 4-2.8 7.3-7.5 9.6z"/>',
  },
  // ZeChat: a task — work that runs later, on its own.
  hourglass: {
    tint: '<path d="M8.6 19.5 12 15.8l3.4 3.7z"/>',
    art: '<line x1="6" y1="3" x2="18" y2="3"/><line x1="6" y1="21" x2="18" y2="21"/><path d="M7.5 3v2.4c0 1.5.7 2.9 1.9 3.8L12 12l2.6-2.8c1.2-.9 1.9-2.3 1.9-3.8V3"/><path d="M7.5 21v-2.4c0-1.5.7-2.9 1.9-3.8L12 12l2.6 2.8c1.2.9 1.9 2.3 1.9 3.8V21"/>',
  },
  clock: {
    tint: '<circle cx="12" cy="12" r="9.5"/>',
    art: '<circle cx="12" cy="12" r="9.5"/><polyline points="12 6.8 12 12 15.6 14"/>',
  },
  star: {
    tint: '<path d="M12 2.8a1 1 0 0 1 .9.6l2.2 4.6 5 .7a1 1 0 0 1 .6 1.7l-3.7 3.6.9 5a1 1 0 0 1-1.5 1L12 17.6l-4.4 2.4a1 1 0 0 1-1.5-1l.9-5-3.7-3.6a1 1 0 0 1 .6-1.7l5-.7 2.2-4.6a1 1 0 0 1 .9-.6z"/>',
    art: '<path d="M12 2.8a1 1 0 0 1 .9.6l2.2 4.6 5 .7a1 1 0 0 1 .6 1.7l-3.7 3.6.9 5a1 1 0 0 1-1.5 1L12 17.6l-4.4 2.4a1 1 0 0 1-1.5-1l.9-5-3.7-3.6a1 1 0 0 1 .6-1.7l5-.7 2.2-4.6a1 1 0 0 1 .9-.6z"/>',
  },
  sparkle: {
    tint: '<path d="M11 2.5a.7.7 0 0 1 1.3 0l1.5 5.2 5.2 1.5a.7.7 0 0 1 0 1.3l-5.2 1.5-1.5 5.2a.7.7 0 0 1-1.3 0L9.5 12 4.3 10.5a.7.7 0 0 1 0-1.3L9.5 7.7z"/>',
    art: '<path d="M11 2.5a.7.7 0 0 1 1.3 0l1.5 5.2 5.2 1.5a.7.7 0 0 1 0 1.3l-5.2 1.5-1.5 5.2a.7.7 0 0 1-1.3 0L9.5 12 4.3 10.5a.7.7 0 0 1 0-1.3L9.5 7.7z"/><path d="M18.4 16a.5.5 0 0 1 .9 0l.5 1.9 1.9.5a.5.5 0 0 1 0 .9l-1.9.5-.5 1.9a.5.5 0 0 1-.9 0l-.5-1.9-1.9-.5a.5.5 0 0 1 0-.9l1.9-.5z"/>',
  },
  tag: {
    tint: '<path d="M2.5 11.2V4.3a1.8 1.8 0 0 1 1.8-1.8h6.9a1.8 1.8 0 0 1 1.3.5l8.3 8.3a2.4 2.4 0 0 1 0 3.4l-6.5 6.5a2.4 2.4 0 0 1-3.4 0L3 12.5a1.8 1.8 0 0 1-.5-1.3z"/>',
    art: '<path d="M2.5 11.2V4.3a1.8 1.8 0 0 1 1.8-1.8h6.9a1.8 1.8 0 0 1 1.3.5l8.3 8.3a2.4 2.4 0 0 1 0 3.4l-6.5 6.5a2.4 2.4 0 0 1-3.4 0L3 12.5a1.8 1.8 0 0 1-.5-1.3z"/>' + dot(7.2, 7.2, 1.15),
  },
  command: {
    art: '<path d="M18 3a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3 3 3 0 0 0 3-3 3 3 0 0 0-3-3H6a3 3 0 0 0-3 3 3 3 0 0 0 3 3 3 3 0 0 0 3-3V6a3 3 0 0 0-3-3 3 3 0 0 0-3 3 3 3 0 0 0 3 3h12a3 3 0 0 0 3-3 3 3 0 0 0-3-3z"/>',
  },
  message: {
    tint: '<path d="M5 3.5h14A2.5 2.5 0 0 1 21.5 6v9a2.5 2.5 0 0 1-2.5 2.5H8l-5 4V6A2.5 2.5 0 0 1 5 3.5z"/>',
    art: '<path d="M5 3.5h14A2.5 2.5 0 0 1 21.5 6v9a2.5 2.5 0 0 1-2.5 2.5H8l-5 4V6A2.5 2.5 0 0 1 5 3.5z"/>',
  },
  file: {
    tint: '<path d="M13 2.5H6.5A2.5 2.5 0 0 0 4 5v14a2.5 2.5 0 0 0 2.5 2.5h11A2.5 2.5 0 0 0 20 19V9.5z"/>',
    art: '<path d="M13 2.5H6.5A2.5 2.5 0 0 0 4 5v14a2.5 2.5 0 0 0 2.5 2.5h11A2.5 2.5 0 0 0 20 19V9.5z"/><path d="M13 2.5V9.5H20"/>',
  },
  mic: {
    tint: '<rect x="9" y="1.5" width="6" height="12.5" rx="3"/>',
    art: '<rect x="9" y="1.5" width="6" height="12.5" rx="3"/><path d="M18.5 11v1a6.5 6.5 0 0 1-13 0v-1"/><line x1="12" y1="18.5" x2="12" y2="22.5"/>',
  },
  plug: {
    tint: '<path d="M6 8.5h12V11a6 6 0 0 1-12 0z"/>',
    art: '<path d="M12 22v-5"/><path d="M9 8.5V2.5"/><path d="M15 8.5V2.5"/><path d="M6 8.5h12V11a6 6 0 0 1-12 0z"/>',
  },
  zap: {
    tint: '<path d="M13.4 2.4a.6.6 0 0 1 1 .6L13.2 10h6.2a.7.7 0 0 1 .5 1.2l-9.3 10.4a.6.6 0 0 1-1-.6L10.8 14H4.6a.7.7 0 0 1-.5-1.2z"/>',
    art: '<path d="M13.4 2.4a.6.6 0 0 1 1 .6L13.2 10h6.2a.7.7 0 0 1 .5 1.2l-9.3 10.4a.6.6 0 0 1-1-.6L10.8 14H4.6a.7.7 0 0 1-.5-1.2z"/>',
  },
  user: {
    tint: '<circle cx="12" cy="8" r="4"/>',
    art: '<circle cx="12" cy="8" r="4"/><path d="M4.5 21v-1.5A4.5 4.5 0 0 1 9 15h6a4.5 4.5 0 0 1 4.5 4.5V21"/>',
  },
  monitor: {
    tint: '<rect x="2.5" y="3.5" width="19" height="14" rx="3"/>',
    art: '<rect x="2.5" y="3.5" width="19" height="14" rx="3"/><line x1="12" y1="17.5" x2="12" y2="21"/><line x1="7.5" y1="21" x2="16.5" y2="21"/>',
  },
  paperclip: {
    art: '<path d="M21 11.5l-9 9a5.7 5.7 0 0 1-8-8l9-9a3.8 3.8 0 0 1 5.4 5.4l-9 9a1.9 1.9 0 0 1-2.7-2.7l8.2-8.2"/>',
  },
  clip: {
    art: '<path d="M21 11.5l-9 9a5.7 5.7 0 0 1-8-8l9-9a3.8 3.8 0 0 1 5.4 5.4l-9 9a1.9 1.9 0 0 1-2.7-2.7l8.2-8.2"/>',
  },
  "arrow-up": { art: '<line x1="12" y1="19" x2="12" y2="5.5"/><polyline points="5.5 12 12 5.5 18.5 12"/>' },
  send: {
    tint: '<path d="M21.3 2.7 2.9 9.1a.6.6 0 0 0 0 1.1l7.4 3.5 3.5 7.4a.6.6 0 0 0 1.1 0z"/>',
    art: '<path d="M21.3 2.7 2.9 9.1a.6.6 0 0 0 0 1.1l7.4 3.5 3.5 7.4a.6.6 0 0 0 1.1 0z"/><line x1="21.3" y1="2.7" x2="10.3" y2="13.7"/>',
  },
  sliders: {
    art: '<line x1="4" y1="21" x2="4" y2="15"/><line x1="4" y1="10.5" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="13"/><line x1="12" y1="8.5" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="17"/><line x1="20" y1="12.5" x2="20" y2="3"/>' + dot(4, 12.7, 2.1) + dot(12, 10.7, 2.1) + dot(20, 14.7, 2.1),
  },
  database: {
    tint: '<ellipse cx="12" cy="5.5" rx="8.5" ry="3"/>',
    art: '<ellipse cx="12" cy="5.5" rx="8.5" ry="3"/><path d="M20.5 12c0 1.7-3.8 3-8.5 3s-8.5-1.3-8.5-3"/><path d="M3.5 5.5v13c0 1.7 3.8 3 8.5 3s8.5-1.3 8.5-3v-13"/>',
  },
  cpu: {
    tint: '<rect x="8.5" y="8.5" width="7" height="7" rx="2.5"/>',
    art: '<rect x="4" y="4" width="16" height="16" rx="4.5"/><rect x="8.5" y="8.5" width="7" height="7" rx="2.5"/><line x1="9" y1="1.5" x2="9" y2="4"/><line x1="15" y1="1.5" x2="15" y2="4"/><line x1="9" y1="20" x2="9" y2="22.5"/><line x1="15" y1="20" x2="15" y2="22.5"/><line x1="20" y1="9" x2="22.5" y2="9"/><line x1="20" y1="15" x2="22.5" y2="15"/><line x1="1.5" y1="9" x2="4" y2="9"/><line x1="1.5" y1="15" x2="4" y2="15"/>',
  },
  lock: {
    tint: '<rect x="3.5" y="10.5" width="17" height="11.5" rx="4"/>',
    art: '<rect x="3.5" y="10.5" width="17" height="11.5" rx="4"/><path d="M7.5 10.5V7a4.5 4.5 0 0 1 9 0v3.5"/>' + dot(12, 16.2, 1.2),
  },
  "hard-drive": {
    tint: '<path d="M2.5 12h19v5.5A2.5 2.5 0 0 1 19 20H5a2.5 2.5 0 0 1-2.5-2.5z"/>',
    art: '<path d="M2.5 12h19"/><path d="M5.6 5.1 2.5 12v5.5A2.5 2.5 0 0 0 5 20h14a2.5 2.5 0 0 0 2.5-2.5V12l-3.1-6.9A2 2 0 0 0 16.6 4H7.4a2 2 0 0 0-1.8 1.1z"/>' + dot(6.5, 16, 1.05) + dot(10.5, 16, 1.05),
  },
  "eye-off": {
    art: '<path d="M17.9 17.9A10 10 0 0 1 12 20c-7 0-11-8-11-8a18.4 18.4 0 0 1 5.1-5.9M9.9 4.2A9.1 9.1 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.2 3.2m-6.7-1.1a3 3 0 1 1-4.2-4.2"/><line x1="2" y1="2" x2="22" y2="22"/>',
  },
  eye: {
    tint: '<circle cx="12" cy="12" r="3.2"/>',
    art: '<path d="M1.5 12S5.3 4.5 12 4.5 22.5 12 22.5 12 18.7 19.5 12 19.5 1.5 12 1.5 12z"/><circle cx="12" cy="12" r="3.2"/>',
  },

  // --- Welcome chips ------------------------------------------------------
  // Rendered at 27 px, so these carry a face. Same construction rules as the
  // rest of the set — they are the same family wearing a smile, not clip art.
  "welcome-calendar": {
    tint: '<path d="M3 10.5h18v8A3.5 3.5 0 0 1 17.5 22h-11A3.5 3.5 0 0 1 3 18.5z"/>',
    art: '<rect x="3" y="4.5" width="18" height="17.5" rx="4.5"/><line x1="8" y1="2.5" x2="8" y2="6.5"/><line x1="16" y1="2.5" x2="16" y2="6.5"/><line x1="3" y1="10.5" x2="21" y2="10.5"/>' + dot(9, 15) + dot(15, 15) + blush(6.6, 16.4) + blush(17.4, 16.4) + smile(12, 16.6),
  },
  "welcome-message": {
    tint: '<path d="M5 3.5h14A2.5 2.5 0 0 1 21.5 6v9a2.5 2.5 0 0 1-2.5 2.5H8l-5 4V6A2.5 2.5 0 0 1 5 3.5z"/>',
    art: '<path d="M5 3.5h14A2.5 2.5 0 0 1 21.5 6v9a2.5 2.5 0 0 1-2.5 2.5H8l-5 4V6A2.5 2.5 0 0 1 5 3.5z"/>' + dot(9.5, 9.5) + dot(15, 9.5) + blush(7.2, 11.4) + blush(17.3, 11.4) + smile(12.2, 11.6),
  },
  "welcome-image": {
    tint: '<rect x="2.5" y="4" width="19" height="16" rx="4.5"/>',
    art: '<rect x="2.5" y="4" width="19" height="16" rx="4.5"/><path d="M2.5 16.2 7.6 11a2 2 0 0 1 2.8 0l4 4"/><path d="m13.6 14.2 1.9-1.8a2 2 0 0 1 2.8 0l3.2 3"/>' + dot(8.4, 8.4, 1.35) + blush(5.6, 9.6),
  },
  "welcome-ask": {
    tint: '<circle cx="12" cy="12" r="9.5"/>',
    art: '<circle cx="12" cy="12" r="9.5"/><path d="M9.4 9.2a2.8 2.8 0 0 1 5.5.7c0 1.8-2.7 2.4-2.7 3.9"/>' + dot(8.4, 15.6, 0.9) + dot(15.6, 15.6, 0.9) + blush(7.4, 13.6) + blush(16.6, 13.6),
  },
  "welcome-search": {
    tint: '<circle cx="10.5" cy="10.5" r="7.5"/>',
    art: '<circle cx="10.5" cy="10.5" r="7.5"/><line x1="21" y1="21" x2="16" y2="16"/>' + dot(8.2, 9.4) + dot(12.8, 9.4) + blush(6.2, 11.6) + blush(14.8, 11.6) + smile(10.5, 12.4),
  },
  "welcome-phone": {
    tint: '<path d="M5.6 2.5h3.1l2 5.6-2.9 1.9a11.5 11.5 0 0 0 5.7 5.7l1.9-2.9 5.6 2v3.1a3 3 0 0 1-3 3C10.4 21 3 13.6 3 5.5a3 3 0 0 1 2.6-3z"/>',
    art: '<path d="M5.6 2.5h3.1l2 5.6-2.9 1.9a11.5 11.5 0 0 0 5.7 5.7l1.9-2.9 5.6 2v3.1a3 3 0 0 1-3 3C10.4 21 3 13.6 3 5.5a3 3 0 0 1 2.6-3z"/>' + dot(9.6, 12.2, 0.85) + dot(13, 8.8, 0.85),
  },
  "welcome-weather": {
    tint: '<circle cx="9" cy="9" r="4.5"/><path d="M8.5 20.5a4 4 0 0 1 .3-8 5.2 5.2 0 0 1 9.8 1.2 3.4 3.4 0 0 1-.6 6.8z"/>',
    art: '<circle cx="9" cy="9" r="4.5"/><path d="M9 1.8v1.4M9 14.8v1.4M3.5 9H2.1M15.9 9h-1.4M5.1 5.1 4.1 4.1M13 13l-1-1"/><path d="M8.5 20.5a4 4 0 0 1 .3-8 5.2 5.2 0 0 1 9.8 1.2 3.4 3.4 0 0 1-.6 6.8z"/>' + dot(11.2, 16.4) + dot(15.6, 16.4) + smile(13.4, 18),
  },
  "welcome-sparkle": {
    tint: '<path d="M11.2 2.6a.8.8 0 0 1 1.6 0l1.6 5.8 5.8 1.6a.8.8 0 0 1 0 1.6l-5.8 1.6-1.6 5.8a.8.8 0 0 1-1.6 0l-1.6-5.8-5.8-1.6a.8.8 0 0 1 0-1.6l5.8-1.6z"/>',
    art: '<path d="M11.2 2.6a.8.8 0 0 1 1.6 0l1.6 5.8 5.8 1.6a.8.8 0 0 1 0 1.6l-5.8 1.6-1.6 5.8a.8.8 0 0 1-1.6 0l-1.6-5.8-5.8-1.6a.8.8 0 0 1 0-1.6l5.8-1.6z"/>' + dot(10.2, 10.4, 0.85) + dot(13.8, 10.4, 0.85) + smile(12, 12.2, 2),
  },
};

const warned = new Set();

/**
 * icon(name, size = 16) → an inline SVG string that paints with currentColor.
 * The element carries `.zc-icon` and `data-zc-icon="<name>"` so app.css can
 * size it and apply the semantic colour families. Unknown names fall back to
 * `file` and warn once per name.
 */
export function icon(name, size = 16) {
  let resolved = String(name ?? "");
  if (!Object.prototype.hasOwnProperty.call(ICONS, resolved)) {
    if (!warned.has(resolved)) {
      warned.add(resolved);
      console.warn(`zesdk: unknown icon "${resolved}", using fallback`);
    }
    resolved = "file";
  }
  const n = Number(size);
  const safeSize = Number.isFinite(n) ? Math.max(8, Math.min(64, n)) : 16;
  const { tint, art } = ICONS[resolved];
  const wash = tint
    ? `<g fill="currentColor" fill-opacity="0.14" stroke="none">${tint}</g>`
    : "";
  return `<svg ${A} class="zc-icon" data-zc-icon="${resolved}" width="${safeSize}" height="${safeSize}" aria-hidden="true">${wash}${art}</svg>`;
}

/** The available icon names (for pickers and docs). */
export const iconNames = Object.keys(ICONS);
