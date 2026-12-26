// Draft figures: small copies kept in the cache, which TeX finds before the originals.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const run = promisify(execFile);
const opts = { timeout: 60000 };

async function shrink(src, dst) {
  if (/\.pdf$/i.test(src)) {
    const { stdout } = await run('pdfinfo', [src], opts);
    if (+stdout.match(/^Pages:\s+(\d+)/m)?.[1] !== 1) throw new Error('multi-page');
    const width = +(stdout.match(/^Page size:\s+([\d.]+)/m)?.[1] ?? 504);
    const dpi = String(Math.max(20, Math.round((110 * 504) / Math.max(width, 100)))); // about 110 dpi at full text width
    const kinds = ['Color', 'Gray'].flatMap((k) => [`-dDownsample${k}Images=true`, `-d${k}ImageDownsampleType=/Average`, `-d${k}ImageResolution=${dpi}`, `-d${k}ImageDownsampleThreshold=1.0`]);
    await run('gs', ['-q', '-dSAFER', '-dBATCH', '-dNOPAUSE', '-sDEVICE=pdfwrite', '-dCompatibilityLevel=1.5', '-dAutoRotatePages=/None', ...kinds, `-sOutputFile=${dst.replaceAll('%', '%%')}`, src], opts);
  } else {
    const { stdout } = await run('identify', ['-units', 'PixelsPerInch', '-format', '%w %x', src], opts);
    const [w, d] = stdout.split(' ').map(parseFloat);
    if (w <= 1000) throw new Error('already small');
    // Lower the density with the pixels, so the printed size stays the same.
    await run('convert', [src, '-resize', '1000x', '-units', 'PixelsPerInch', '-density', String(((d || 72) * 1000) / w), dst], opts);
  }
}

/** Make or refresh small copies of the large figures listed in a previous build's .fls file. */
export async function prepare(root, dir, flsFiles) {
  const figs = new Set();
  for (const f of flsFiles) {
    for (const l of (await fsp.readFile(f, 'utf8').catch(() => '')).split('\n')) {
      if (!l.startsWith('INPUT ') || !/\.(pdf|png|jpe?g)$/i.test(l)) continue;
      const full = path.resolve(root, l.slice(6));
      for (const base of [dir, root]) { const r = path.relative(base, full); if (!r.startsWith('..') && !path.isAbsolute(r)) { figs.add(r); break; } }
    }
  }
  const jobs = [...figs];
  const work = async () => {
    for (let rel; (rel = jobs.pop());) {
      const src = path.join(root, rel), dst = path.join(dir, rel), mark = dst + '.source';
      const st = await fsp.stat(src).catch(() => null);
      if (!st || st.size < 300e3) continue;
      const want = `${st.size}:${st.mtimeMs}`;
      if ((await fsp.readFile(mark, 'utf8').catch(() => '')) === want) continue;
      await fsp.mkdir(path.dirname(dst), { recursive: true });
      const tmp = path.join(path.dirname(dst), `tmp-${path.basename(dst)}`);
      try {
        await shrink(src, tmp);
        // Keep the original where shrinking does not help.
        await (((await fsp.stat(tmp)).size < st.size * 0.8) ? fsp.rename(tmp, dst) : fsp.copyFile(src, dst));
      } catch { await fsp.copyFile(src, dst); }
      await fsp.writeFile(mark, want);
    }
  };
  await Promise.all([work(), work(), work(), work()]);
}
export const available = () => ['gs', 'pdfinfo', 'convert', 'identify'].every((c) => (process.env.PATH ?? '').split(':').some((d) => fs.existsSync(path.join(d, c))));
