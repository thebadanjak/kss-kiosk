// Sastavlja web dio aplikacije za jedan način rada: kiosk | blagajna | kuhinja | admin
// Upotreba: node scripts/build-web.mjs kiosk   (ili: all)
// Supabase podaci: varijable KSS_SUPABASE_URL i KSS_SUPABASE_ANON_KEY, inače kss.config.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = process.argv[2] || 'kiosk';
const modes = arg === 'all' ? ['kiosk', 'blagajna', 'kuhinja', 'admin', 'web'] : arg === 'pages' ? ['web', 'admin'] : [arg];

let cfg = {};
const cfgFile = path.join(root, 'kss.config.json');
if (fs.existsSync(cfgFile)) cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
const supabaseUrl = (process.env.KSS_SUPABASE_URL || cfg.supabaseUrl || '').trim();
const supabaseAnonKey = (process.env.KSS_SUPABASE_ANON_KEY || cfg.supabaseAnonKey || '').trim();
const restaurantId = (process.env.KSS_RESTAURANT_ID || cfg.restaurantId || '').trim();

function copyFonts(outVendor) {
  const fontsOut = path.join(outVendor, 'fonts');
  const sheets = [
    ['@fontsource/saira', ['400', '500', '600', '700']],
    ['@fontsource/saira-condensed', ['800']],
  ];
  const imports = [];
  for (const [pkg, weights] of sheets) {
    const dir = path.join(root, 'node_modules', pkg);
    if (!fs.existsSync(dir)) { console.warn(`! ${pkg} nije instaliran, koristi se rezervni font`); continue; }
    const name = pkg.split('/')[1];
    fs.mkdirSync(path.join(fontsOut, name, 'files'), { recursive: true });
    for (const w of weights) {
      const cssPath = path.join(dir, `${w}.css`);
      if (!fs.existsSync(cssPath)) continue;
      const css = fs.readFileSync(cssPath, 'utf8');
      for (const m of css.matchAll(/url\(\.\/files\/([^)]+)\)/g)) {
        const src = path.join(dir, 'files', m[1]);
        if (fs.existsSync(src)) fs.copyFileSync(src, path.join(fontsOut, name, 'files', m[1]));
      }
      fs.writeFileSync(path.join(fontsOut, name, `${w}.css`), css);
      imports.push(`@import url("fonts/${name}/${w}.css");`);
    }
  }
  fs.writeFileSync(path.join(outVendor, 'fonts.css'), imports.join('\n') + '\n');
}

for (const mode of modes) {
  const out = path.join(root, 'dist', mode);
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'vendor'), { recursive: true });
  if (mode === 'web') {
    // javna stranica: samo web/ (bez koda blagajne i administracije)
    for (const f of ['index.html', 'web.js', 'web.css']) fs.copyFileSync(path.join(root, 'web', f), path.join(out, f));
  } else {
    for (const f of ['index.html', 'app.js', 'style.css']) fs.copyFileSync(path.join(root, 'app', f), path.join(out, f));
  }
  fs.cpSync(path.join(root, 'app', 'img'), path.join(out, 'img'), { recursive: true });
  fs.cpSync(path.join(root, 'app', 'data'), path.join(out, 'data'), { recursive: true });

  const sbUmd = path.join(root, 'node_modules', '@supabase', 'supabase-js', 'dist', 'umd', 'supabase.js');
  if (fs.existsSync(sbUmd)) fs.copyFileSync(sbUmd, path.join(out, 'vendor', 'supabase.js'));
  else { console.warn('! @supabase/supabase-js nije instaliran (npm install), aplikacija će raditi u demo načinu'); fs.writeFileSync(path.join(out, 'vendor', 'supabase.js'), ''); }

  copyFonts(path.join(out, 'vendor'));

  fs.writeFileSync(path.join(out, 'config.js'),
    `window.KSS_MODE=${JSON.stringify(mode)};\nwindow.KSS_CONFIG=${JSON.stringify(mode === 'web' ? { supabaseUrl, supabaseAnonKey, restaurantId } : { supabaseUrl, supabaseAnonKey })};\n`);
  console.log(`✓ dist/${mode}  (${supabaseUrl ? 'Supabase: ' + supabaseUrl : 'demo način, bez Supabasea'}${mode === 'web' && supabaseUrl && !restaurantId ? ' · NEDOSTAJE KSS_RESTAURANT_ID, web radi u demo načinu' : ''})`);
}

// GitHub Pages: web stranica na adresi repozitorija, administracija na /admin/
if (arg === 'pages') {
  const out = path.join(root, 'dist', 'pages');
  fs.rmSync(out, { recursive: true, force: true });
  fs.cpSync(path.join(root, 'dist', 'web'), out, { recursive: true });
  fs.cpSync(path.join(root, 'dist', 'admin'), path.join(out, 'admin'), { recursive: true });
  fs.writeFileSync(path.join(out, '.nojekyll'), '');
  console.log('✓ dist/pages  (web na /, administracija na /admin/)');
}
