'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PLUGIN_PATH = path.join(ROOT, 'Plugins', 'Pinduoduo.lpx');
const SCRIPT_PATH = path.join(ROOT, 'Scripts', 'pdddk.js');
const PLUGIN = fs.readFileSync(PLUGIN_PATH, 'utf8');
const SCRIPT_URL = 'https://raw.githubusercontent.com/imthnio/loon-pdddk/main/Scripts/pdddk.js';
const EXPECTED_HOSTS = ['m.pinduoduo.net', 'api.pinduoduo.com', 'mobile.yangkeduo.com'];

function section(name) {
  const start = PLUGIN.indexOf(`[${name}]`);
  assert.notEqual(start, -1, `missing [${name}] section`);
  const rest = PLUGIN.slice(start + name.length + 2);
  const next = rest.search(/^\[[^\]]+\]$/m);
  return (next === -1 ? rest : rest.slice(0, next)).trim();
}

test('plugin metadata and required sections are present', () => {
  for (const key of ['name', 'desc', 'author', 'homepage', 'icon', 'loon_version', 'date', 'tag', 'type']) {
    assert.match(PLUGIN, new RegExp(`^#!${key} = .+$`, 'm'), `missing #!${key}`);
  }
  assert.match(PLUGIN, /^#!loon_version = 3\.5\.1\(983\)$/m);
  assert.match(PLUGIN, /^#!type = normal$/m);
  assert.ok(fs.statSync(SCRIPT_PATH).isFile());
});

test('MITM covers exactly the three upstream hostnames', () => {
  const mitm = section('Mitm');
  const hostnameLine = mitm.split('\n').find(line => line.startsWith('hostname = '));
  assert.ok(hostnameLine, 'missing Mitm hostname line');
  assert.deepEqual(
    hostnameLine.slice('hostname = '.length).split(',').map(item => item.trim()),
    EXPECTED_HOSTS
  );
});

test('UDP/443 is rejected for every MITM host so traffic falls back to TCP', () => {
  const rules = section('Rule').split('\n').filter(line => line && !line.startsWith('#'));
  assert.equal(rules.length, 3);
  for (const host of EXPECTED_HOSTS) {
    assert.ok(
      rules.includes(`AND,((DOMAIN,${host}),(PROTOCOL,UDP),(DEST-PORT,443)),REJECT`),
      `missing UDP 443 rule for ${host}`
    );
  }
});

test('request scripts mirror the upstream URL coverage and point to the hosted Loon script', () => {
  const scripts = section('Script').split('\n').filter(line => line.startsWith('request if '));
  assert.equal(scripts.length, 3);
  const expected = [
    /^https:\/\/m\.pinduoduo\.net\//i,
    /^https:\/\/api\.pinduoduo\.com\/api\//i,
    /^https:\/\/mobile\.yangkeduo\.com\//i,
  ];

  scripts.forEach((line, index) => {
    const match = line.match(/^request if \$\{url\} ~= \/(.+)\/i then script\("([^"]+)"\) with tag="([^"]+)", timeout=(\d+)$/);
    assert.ok(match, `request rule did not parse: ${line}`);
    assert.equal(match[2], SCRIPT_URL);
    assert.equal(match[4], '20');
    const regex = new RegExp(match[1], 'i');
    assert.equal(regex.source, expected[index].source);
  });

  const positive = [
    'https://m.pinduoduo.net/tandy_vase.html?x=1',
    'https://api.pinduoduo.com/api/neptune/random',
    'https://mobile.yangkeduo.com/some/path',
  ];
  const negative = [
    'https://m.pinduoduo.net.evil.example/collect',
    'https://api.pinduoduo.com/other/path',
    'https://evil.example/m.pinduoduo.net/',
  ];
  for (let i = 0; i < scripts.length; i += 1) {
    const pattern = new RegExp(scripts[i].match(/~= \/(.+)\/i then/)[1], 'i');
    assert.equal(pattern.test(positive[i]), true, `rule ${i + 1} should match its positive fixture`);
    assert.equal(pattern.test(negative[i]), false, `rule ${i + 1} should reject its negative fixture`);
  }
});

test('one enabled cron runs at 08:18 daily with the hosted script', () => {
  const crons = section('Script').split('\n').filter(line => line.startsWith('cron '));
  assert.deepEqual(crons, [
    `cron "18 8 * * *" then script("${SCRIPT_URL}") with enable=true, tag="拼多多打卡 · 每日 08:18", timeout=120`,
  ]);
});

test('no Quantumult X runtime hooks remain in the Loon deliverables', () => {
  const scriptCode = fs.readFileSync(SCRIPT_PATH, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(PLUGIN, /\[rewrite_local\]|\[task_local\]|script-request-header|\$task\.fetch|\$prefs|\$notify\b/);
  assert.doesNotMatch(scriptCode, /\$task\.fetch|\$prefs\.|(?:^|[^A-Za-z])\$notify\s*\(|clearTimeout\(/);
});
