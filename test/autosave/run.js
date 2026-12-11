// End-to-end checks that everything is saved to the Ledger folder / kDrive
// automatically. Runs the real main.js + preload.js + src/index.html with a
// fake Electron in jsdom, against throwaway temp folders.
//   npm run test:autosave            (needs: npm install, for jsdom)
const { spawnSync } = require('child_process');
const path = require('path');
const runs = [['t1_fresh_mac.js'], ['t2_more.js', '-', 'all'], ['t5_auto.js', '-', 'all'], ['t7_syncdot.js'], ['t8_screenprefs.js'], ['t9_mt5scope.js']];
let failed = 0;
for (const r of runs) {
  const out = spawnSync(process.execPath, [path.join(__dirname, r[0]), ...r.slice(1)], { encoding: 'utf8', timeout: 240000 });
  const lines = (out.stdout + out.stderr).split('\n').filter(l => /PASS|FAIL/.test(l));
  lines.forEach(l => console.log('  ' + l.trim()));
  if (out.status !== 0) failed++;
}
console.log(failed ? `\n${failed} group(s) FAILED` : '\nALL AUTOSAVE CHECKS PASS');
process.exit(failed ? 1 : 0);
