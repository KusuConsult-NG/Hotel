// Regenerates the Tizen and webOS wrapper icons: node scripts/gen-tv-icons.mjs (from the repo root).
import sharp from 'sharp';
// Simple mark: amber TV outline with stand on the TV screens' near-black, no text (no font dependency).
const mark = (w, h) => {
  const s = Math.min(w, h); const x = (w - s) / 2; const y = (h - s) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1c1917"/><stop offset="1" stop-color="#0a0a0a"/></linearGradient></defs>
  <rect width="${w}" height="${h}" rx="${s * 0.18}" fill="url(#bg)"/>
  <g transform="translate(${x} ${y}) scale(${s / 100})">
    <rect x="17" y="24" width="66" height="44" rx="6" fill="none" stroke="#fbbf24" stroke-width="5"/>
    <rect x="27" y="40" width="30" height="5" rx="2.5" fill="#fcd34d"/>
    <rect x="27" y="50" width="20" height="4" rx="2" fill="#fcd34d" opacity="0.6"/>
    <path d="M42 68 L38 78 M58 68 L62 78" stroke="#fbbf24" stroke-width="5" stroke-linecap="round"/>
    <rect x="32" y="76" width="36" height="5" rx="2.5" fill="#fbbf24"/>
  </g></svg>`;
};
const out = [
  ['webos-app/icon.png', 80, 80],
  ['webos-app/largeIcon.png', 130, 130],
  ['tizen-app/icon.png', 512, 423],
];
for (const [file, w, h] of out) {
  await sharp(Buffer.from(mark(w, h))).png().toFile(file);
  console.log(file, (await sharp(file).metadata()).width + 'x' + (await sharp(file).metadata()).height);
}
