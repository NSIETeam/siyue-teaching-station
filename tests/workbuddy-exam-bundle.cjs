'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const script = path.join(__dirname, '../js/workbuddy-import.js');
const api = require(script);
const { parse, limits } = api;
const browser = vm.createContext({ atob, btoa });
vm.runInContext(fs.readFileSync(script, 'utf8'), browser);
assert.equal(typeof browser.WorkBuddyImport.parse, 'function');

const format = 'mathbank.exam-bundle';
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jMioAAAAASUVORK5CYII=';
const jpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oACAEBAAA/APn+v//Z';
const file = (name, data = png) => ({ name, data });
const run = doc => parse(JSON.stringify(doc));
const text = { content: '已知 $x < y$，求 $\\frac{x}{y}$。' };

const doc = {
  format, version: 1,
  questions: [
    { ...text, content: text.content + '![示意](题图.png) ![](题图.png)',
      answer_markdown: '解析 ![](解析.jpg)', referenced_images: ['题图.png', '待核.png'],
      image_paths: ['待核.png', '解析.jpg'], difficulty: 'hard', question_type: 'drawing',
      category_compulsory: '必修一', category_chapter: '第一章', category_knowledge: '集合',
      subject: 'math', source: '课堂', id: 8 },
    null,
    { content: '另见 ![](缺失.png)' },
    { content: '共用 ![](题图.png)', answer_markdown: '![](题图.png)' }
  ],
  images: [file('题图.png'), file('解析.jpg', jpeg), file('待核.png'), file('未用.png')]
};
const r = parse('\ufeff' + JSON.stringify(doc));
assert.equal(r.ok, true);
assert.deepEqual(r.questions.map(q => q.index), [1, 4]);
assert.deepEqual(r.errors.map(e => [e.scope, e.index, e.code]),
  [['question', 2, 'STEM_REQUIRED'], ['question', 3, 'IMAGE_MISSING']]);
assert.deepEqual(r.questions[0].imageRefs, { stem: ['题图.png'], answer: ['解析.jpg'], extra: ['待核.png'] });
assert.deepEqual(r.questions[1].imageRefs, { stem: ['题图.png'], answer: ['题图.png'], extra: [] });
assert.deepEqual(r.questions[0].referenced_images, ['题图.png', '解析.jpg', '待核.png']);
assert.equal(r.questions[0].category_knowledge, '集合');
assert.equal(r.questions[0].difficulty, 'challenge');
assert.equal(r.questions[0].content, doc.questions[0].content);
assert.equal(Object.hasOwn(r.questions[0], 'id'), false);
assert.equal(r.images['解析.jpg'], jpeg);
assert.equal(r.images['待核.png'], png);
assert.equal(Object.hasOwn(r.images, '未用.png'), false);
assert.equal(Object.getPrototypeOf(r.images), null);

assert.equal(run({ questions: [text] }).questions[0].question_type, 'detailed_answer');
assert.equal(run({ type: format, data: [{}, text] }).questions[0].index, 2);
for (const invalid of [
  [], { data: [text] }, { type: format, data: [{}] },
  { type: format, data: [text], questions: [text] },
  { type: 'mathbank-wb-share', questions: [text] },
  { questions: [text], settings: {}, drafts: [] },
  { questions: [text], images: { 'x.png': png } },
  { type: format, version: 2, questions: [text] },
  { type: format, schema: 'other', questions: [text] }
]) assert.equal(run(invalid).ok, false);
assert.equal(parse('```json\n{}\n```').errors[0].code, 'INVALID_JSON');
assert.equal(parse({}).errors[0].code, 'INPUT_TYPE');
assert.equal(parse('中'.repeat(Math.floor(limits.jsonBytes / 3) + 1)).errors[0].code, 'INPUT_LIMIT');
assert.equal(run({ questions: Array(limits.questions + 1).fill(text) }).errors[0].code, 'QUESTION_LIMIT');
assert.equal(run({ questions: [text], images: Array(limits.images + 1).fill(null) }).errors[0].code, 'IMAGE_LIMIT');
assert.equal(run({ questions: [{ content: 'a'.repeat(limits.markdownChars + 1) }] }).errors[0].code, 'FIELD_VALUE');
assert.equal(run({ questions: [{ ...text, question_type: 'bogus' }] }).errors[0].code, 'QUESTION_TYPE');

for (const badRef of [
  '![](https://example.invalid/x.png)', '![](//example.invalid/x.png)', '![](../x.png)',
  '![](file:///tmp/x.png)', '![](javascript:alert(1))', '![](' + png + ')',
  '![a][outside]\n[outside]: https://example.invalid/x.png',
  '<img src="https://example.invalid/x.png">', '![](x.png "title")'
]) {
  const out = run({ questions: [{ ...text, answer_markdown: badRef }, text], images: [file('x.png')] });
  assert.equal(out.questions.length, 1, badRef);
  assert.equal(out.errors[0].scope, 'question');
  assert.deepEqual(Object.keys(out.images), []);
}
for (const bad of [
  file('../x.png'), file('https://example.invalid/x.png'), file('x.svg', 'data:image/svg+xml;base64,PHN2Zz4='),
  file('x.png', jpeg), file('x.png', 'https://example.invalid/x.png'),
  file('x.png', 'data:image/png;base64,PHN2Zz4='), file('x.png', png + '\n'),
  file('x.png', png.slice(0, -16)), file('x.png', 'data:image/png;base64,' + 'A'.repeat(3 * limits.imageBytes))
]) {
  const out = run({ questions: [{ ...text, referenced_images: ['x.png'] }, text], images: [bad] });
  assert.equal(out.questions.length, 1, bad.name);
  assert.equal(out.errors[0].scope, 'image');
  assert.equal(out.errors[1].code, 'IMAGE_MISSING');
}
const duplicate = run({
  questions: [{ ...text, image_paths: ['x.png'] }, text],
  images: [file('x.png'), file('x.png')]
});
assert.deepEqual(duplicate.errors.map(e => e.code), ['IMAGE_DUPLICATE', 'IMAGE_DUPLICATE', 'IMAGE_MISSING']);
assert.equal(duplicate.questions.length, 1);
const tooWide = Buffer.from(png.split(',')[1], 'base64');
tooWide.writeUInt32BE(limits.dimension + 1, 16);
assert.equal(run({ questions: [text], images: [file('x.png',
  'data:image/png;base64,' + tooWide.toString('base64'))] }).errors[0].code, 'IMAGE_RASTER');

console.log('WorkBuddy exam-bundle parser: passed');
