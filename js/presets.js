// Static configuration: Rainier Electric's brand defaults, themes, logos and output sizes.

// Rainier Electric is an electrical contractor: job types offered as quick picks in the editor,
// and the starting hashtags for the brand.
export const JOB_CATEGORIES = ['Panel Upgrade', 'EV Charger', 'Generator', 'Lighting', 'Rewiring', 'Mini-Split', 'Service Call'];
const HASHTAGS = '#rainierelectric #electrician #electrical #electricalcontractor #pennsylvania';

export const SIZES = {
  square:    { label: 'Square',    hint: '1:1 · Feed',      w: 1080, h: 1080 },
  portrait:  { label: 'Portrait',  hint: '4:5 · Instagram', w: 1080, h: 1350 },
  story:     { label: 'Story',     hint: '9:16 · Reels',    w: 1080, h: 1920 },
  landscape: { label: 'Landscape', hint: '1.91:1 · FB/Google', w: 1200, h: 628 },
};

export const HEADLINE_TAGS = ['Hazard Spotlight', 'Project Spotlight', 'Found & Fixed', 'Service Spotlight', 'Safety Tips', 'Customer Review', 'Before & After', 'Just Completed'];

// Size choices for the logo on the graphics.
export const ELEMENT_SIZES = {
  s: { label: 'S', name: 'Small', scale: 0.75 },
  m: { label: 'M', name: 'Medium', scale: 1 },
  l: { label: 'L', name: 'Large', scale: 1.35 },
  xl: { label: 'XL', name: 'Extra large', scale: 1.7 },
};

// Color themes: `primary` is the background, `accent` the highlight. All sampled from Rainier's own
// logo and posts except the original Rainier Blue & Yellow.
export const THEMES = [
  { id: 'rainier', name: 'Rainier Blue & Yellow', primary: '#0b3d91', accent: '#ffcc00' },
  { id: 'rainier-logo', name: 'Rainier Logo Blue', primary: '#0d66c6', accent: '#fbd307' },
  { id: 'rainier-spotlight', name: 'Rainier Spotlight Navy', primary: '#012a57', accent: '#fcd32a' },
  { id: 'rainier-storm', name: 'Rainier Storm Night', primary: '#031b3e', accent: '#f6be09' },
  { id: 'rainier-summer', name: 'Rainier Summer Blue', primary: '#16659e', accent: '#f7da18' },
];
// Rainier Electric logos with transparent backgrounds, in icons/logos/. `light` ones are drawn in
// navy for light backgrounds; the rest are white and yellow for dark or blue backgrounds.
export const RAINIER_LOGOS = [
  { file: 'rainier-badge.png', name: 'Full logo' },
  { file: 'rainier-wordmark.png', name: 'Wordmark' },
  { file: 'rainier-wordmark-navy.png', name: 'Wordmark, navy', light: true },
  { file: 'rainier-mark.png', name: 'Bolt R' },
  { file: 'rainier-mark-navy.png', name: 'Bolt R, navy', light: true },
  { file: 'rainier-mountain-white.png', name: 'Mountain' },
  { file: 'rainier-mountain-navy.png', name: 'Mountain, navy', light: true },
  { file: 'rainier-arch.png', name: 'Arch badge' },
  { file: 'rainier-arch-navy.png', name: 'Arch badge, navy', light: true },
];

// Rainier Electric's details: the starting point for the brand, and the placeholders on the Brand screen.
export const RAINIER_PILLARS = ['Residential & Commercial', 'Safe & Code Compliant', 'Reliable Service', 'Powering What Matters'];
export const RAINIER_BRAND = {
  name: 'Rainier Electric',
  trade: 'electrical',
  phone: '(717) 779-8918',
  website: 'www.rainierelectricpa.com',
  serviceArea: 'York & Lancaster, PA',
  primary: '#0b3d91',
  accent: '#ffcc00',
  hashtags: HASHTAGS,
  slogan: 'Powering What Matters',
  cornerTag: 'Quality Work Brighter Tomorrows',
  pillars: RAINIER_PILLARS,
};

export const themeFor = (c) => THEMES.find((t) => t.primary.toLowerCase() === String(c.primary).toLowerCase() && t.accent.toLowerCase() === String(c.accent).toLowerCase()) || null;


export function newClient(overrides = {}) {
  return {
    id: crypto.randomUUID(),
    name: '',
    trade: 'electrical',
    phone: '',
    website: '',
    serviceArea: '',
    primary: THEMES[0].primary,
    accent: THEMES[0].accent,
    logoSize: 'm',
    logo: null,
    hashtags: HASHTAGS,
    slogan: '',          // script line in the footer
    cornerTag: '',       // yellow corner tag on project posts
    pillars: [],         // up to 4 short promises in the footer
    updated: Date.now(),
    ...overrides,
  };
}

export function newProject(overrides = {}) {
  return {
    id: crypto.randomUUID(),
    clientId: null,
    title: '',
    description: '',
    category: '',
    location: '',
    headline: 'Project Spotlight',
    subtitle: '',        // second headline line, printed in the accent color
    kicker: '',          // small spaced line under the header title (e.g. "See it. Know it. Stay safe.")
    signoff: '',         // short script line (e.g. "Looking forward to the trim out!")
    kind: '',            // what the AI decided the photos show: hazard, before_after, fixed, project, in_progress, promo, tips, review
    marks: {},           // photo slot -> { label, caption } — hazard tags and captions under photos
    risks: [],           // hazard posts: bullet list of risks
    solutions: [],       // hazard posts: bullet list of fixes
    callout: '',         // hazard, promo and tips posts: call-to-action box
    points: [],          // promo benefits or numbered safety tips
    template: 'rs-split',
    size: 'square',
    photos: { before: null, after: null },
    extras: [],          // more job photos: [{ key, id, caption }] — carousel slides and video cuts
    adjust: {},          // slot -> { fx, fy, zoom }
    show: { logo: true, contact: true },
    review: { text: '', name: '', stars: 5, source: '' },
    logoSize: '',        // '' = use the brand's default size
    notes: '',           // a few words for the AI writer
    posted: {},          // network -> when it was marked posted: { facebook, instagram, google }
    series: null,        // { id, name, n, of } when the post is one of a series planned from one job
    photoMeta: {},       // slot -> { lat, lon, taken } read from the original photo's EXIF
    created: Date.now(),
    updated: Date.now(),
    ...overrides,
  };
}
