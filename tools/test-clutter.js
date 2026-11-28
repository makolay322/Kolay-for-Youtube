/* Unit test for the text patterns of content/clutter.js: real YouTube labels match, ordinary titles do not.
 *   node tools/test-clutter.js   -> exit 1 on failure */
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.resolve(__dirname, '..', 'extension', 'content', 'clutter.js'), 'utf8');
const re = (name) => { const m = new RegExp('const ' + name + ' = (/.*/[a-z]*);').exec(src); if (!m) throw new Error(name + ' not found'); return eval(m[1]); };
const cases = {
  WATCHING_TEXT: { yes: ['1.2K watching', '1,2 mil assistindo', '1,2 тыс. зрителей', '350 usuarios viendo', '1.2万 人が視聴中'],
    no: ['10 trucos para usuarios de iPhone', 'Реакция зрителей на финал', 'Почему все смотрят это шоу', 'Estou assistindo tudo de novo', '120万 回視聴'] },
  MIX_TITLE: { yes: ['Your Mix', 'Mix – Queen', 'Микс – Кино', 'ミックス - YOASOBI', 'Tu mix', 'Seu mix'],
    no: ['Миксер KitchenAid: обзор', 'ミックスナッツの作り方', 'Mixer review'] },
  COURSE_PODCAST_SHELF: { yes: ['Podcasts', 'Cursos', 'Курсы', 'ポッドキャスト'],
    no: ['Concurso de talentos', 'Recursos gratis', 'Конкурс песни', 'Discursos históricos'] },
  STREAM_ENDED: { yes: ['Streamed 2 days ago', 'Transmitido hace 2 días', 'Transmitido há 2 dias', '2 日前 に配信済み'],
    no: ['Partido transmitido en vivo por TV', 'Jogo transmitido ao vivo'] },
};
let bad = 0, n = 0;
for (const [name, { yes, no }] of Object.entries(cases)) {
  const r = re(name);
  for (const t of yes) { n++; if (!r.test(t)) { bad++; console.error('FAIL', name, 'should match:', t); } }
  for (const t of no) { n++; if (r.test(t)) { bad++; console.error('FAIL', name, 'should not match:', t); } }
}
console.log((n - bad) + '/' + n + ' pattern checks passed');
process.exit(bad ? 1 : 0);
