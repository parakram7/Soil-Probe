/** Soil Probe logo: soil layers, a sprout and a small blue glow. Same drawing as assets/logo.svg. */
export const LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" role="img" aria-label="Soil Probe logo">
<defs><radialGradient id="spg" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#bfe6ff"/><stop offset=".45" stop-color="#3fa9f5"/><stop offset="1" stop-color="#3fa9f5" stop-opacity="0"/></radialGradient></defs>
<rect x="2" y="2" width="60" height="60" rx="16" fill="#faf7f0"/>
<path d="M6 40c8-3 14 2 26-1s18-4 26 0v12a10 10 0 0 1-10 10H16A10 10 0 0 1 6 51z" fill="#8a5a36"/>
<path d="M6 48c9-2 16 2 27-1s17-3 25 0v4a10 10 0 0 1-10 10H16A10 10 0 0 1 6 51z" fill="#5e3b22"/>
<path d="M32 40V24" stroke="#2f7a3d" stroke-width="3.2" stroke-linecap="round" fill="none"/>
<path d="M32 30c-1-7-7-10-13-9 1 6 6 10 13 9z" fill="#3f9a4e"/>
<path d="M32 26c1-7 7-11 14-10-1 7-7 11-14 10z" fill="#2f7a3d"/>
<circle cx="47" cy="47" r="10" fill="url(#spg)"/>
<circle cx="47" cy="47" r="3.4" fill="#e9f6ff"/>
</svg>`;

export function logoEl(size = 40, cls = 'logo'): HTMLElement {
  const span = document.createElement('span');
  span.className = cls;
  span.style.width = `${size}px`;
  span.style.height = `${size}px`;
  span.innerHTML = LOGO_SVG;
  return span;
}

/** Cover illustration (labelled as an illustration wherever shown): strip with a glowing circle and a phone reader. */
export const COVER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 240" aria-hidden="true">
<defs>
<radialGradient id="cg" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#d6f0ff"/><stop offset=".35" stop-color="#4fb3f7"/><stop offset="1" stop-color="#4fb3f7" stop-opacity="0"/></radialGradient>
<linearGradient id="bx" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2a2f2b"/><stop offset="1" stop-color="#151816"/></linearGradient>
</defs>
<ellipse cx="180" cy="222" rx="150" ry="12" fill="#e9e2d2"/>
<rect x="40" y="70" width="190" height="140" rx="18" fill="url(#bx)"/>
<rect x="56" y="86" width="158" height="108" rx="10" fill="#0d100e"/>
<rect x="80" y="112" width="110" height="58" rx="6" fill="#f3efe4"/>
<circle cx="135" cy="141" r="34" fill="url(#cg)"/>
<circle cx="135" cy="141" r="14" fill="none" stroke="#1f6fd1" stroke-width="2" stroke-dasharray="4 3"/>
<circle cx="135" cy="141" r="9" fill="#5cbcff"/>
<rect x="64" y="92" width="22" height="7" rx="3.5" fill="#7b5cff" opacity=".85"/>
<g transform="translate(222 34) rotate(8)">
<rect x="0" y="0" width="92" height="176" rx="16" fill="#1f3d2b"/>
<rect x="7" y="16" width="78" height="138" rx="8" fill="#eef6ff"/>
<circle cx="46" cy="85" r="24" fill="url(#cg)"/>
<circle cx="46" cy="85" r="8" fill="#5cbcff"/>
<rect x="18" y="126" width="56" height="12" rx="6" fill="#1f6fd1"/>
<circle cx="46" cy="8" r="2.5" fill="#cfd8d2"/>
</g>
</svg>`;
