const fs = require('fs');
const p = 'c:/编程语言/LAKBTC.com/assets/img/lak-logo.svg';
let s = fs.readFileSync(p, 'utf8');
const oldTxt = 'GLOBAL ENTERTAINMENT · ELECTRONIC MUSIC';
if (s.indexOf(oldTxt) < 0) { console.error('top ring text not found'); process.exit(1); }
s = s.replace(oldTxt, 'LAK · LAK · LAK · LAK · LAK · LAK');
fs.writeFileSync(p, s);
console.log('ring text replaced');
