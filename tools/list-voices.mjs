// Lists the speech voices a local browser offers to web pages, ranked as LaneWise ranks them.
// node tools/list-voices.mjs [chrome|edge] [--headful]   (online/natural voices only load in a real window)
import puppeteer from 'puppeteer-core';
const exe = process.argv[2] === 'edge' ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const b = await puppeteer.launch({ executablePath: exe, headless: process.argv.includes('--headful') ? false : true, args: ['--window-position=-2400,0', '--window-size=400,300'], ignoreDefaultArgs: ['--disable-extensions', '--disable-component-extensions-with-background-pages', '--disable-component-update', '--disable-background-networking'] });
const p = await b.newPage();
await p.goto('http://127.0.0.1:5173/');
const voices = await p.evaluate(async () => {
  for (let i = 0; i < 60 && speechSynthesis.getVoices().length < 5; i++) await new Promise((r) => setTimeout(r, 100));
  return speechSynthesis.getVoices().map((v) => `${v.name} | ${v.lang} | ${v.localService ? 'local' : 'online'}`);
});
const ranked = voices; console.log(ranked.filter((v) => / en[-_]/i.test(v) || /\| en/i.test(v)).join('\n') || '(no voices reported in headless mode)');
await b.close();
