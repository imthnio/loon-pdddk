'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const SCRIPT_PATH = path.join(ROOT, 'Scripts', 'pdddk.js');
const SCRIPT_SOURCE = fs.readFileSync(SCRIPT_PATH, 'utf8');
const STATE_KEY = 'pdd_loon_state_v1';
const WEB_URL = 'https://m.pinduoduo.net/tandy_vase.html?__rp_name=xbrand_points_landing&_pdd_fs=1&anchor_module=point_sign_module&pdduid=123456';
const API_URL = 'https://m.pinduoduo.net/proxy/api/api';
const ANTI = 'anti-token-0123456789abcdefghijklmnopqrstuvwxyz';

const BASE_STATE = {
  token: 'token-old',
  uid: '123456',
  uin: 'uin-1',
  cookies: {
    pdd_user_id: '123456',
    pdd_user_uin: 'uin-1',
    PDDAccessToken: 'token-old',
    api_uid: 'web-api-uid',
  },
  antiToken: ANTI,
  ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148',
  pageUrl: 'https://m.pinduoduo.net/tandy_vase.html?__rp_name=xbrand_points_landing',
  updatedAt: 1700000000000,
};

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    promise.then(
      value => {
        clearTimeout(timer);
        resolve(value);
      },
      error => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

function localToday() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

/**
 * Runs Scripts/pdddk.js inside a small Loon-like JavaScript runtime.
 * Only the APIs used by this script are implemented.
 */
function runPdddk(options = {}) {
  const storage = new Map(Object.entries(options.initialStorage || {}));
  const notifications = [];
  const requests = [];
  const logs = [];
  let doneCalls = 0;
  let doneArgs;
  let resolveDone;
  let rejectDone;
  const donePromise = new Promise((resolve, reject) => {
    resolveDone = resolve;
    rejectDone = reject;
  });

  const context = {
    console: {
      log: (...args) => logs.push(args.map(String).join(' ')),
    },
    $persistentStore: {
      read(key) {
        return storage.has(key) ? storage.get(key) : null;
      },
      write(value, key) {
        if (options.failWrites) return false;
        if (value === undefined || value === null) storage.delete(key);
        else storage.set(key, String(value));
        return true;
      },
      remove() {
        storage.clear();
      },
    },
    $notification: {
      post(title, subtitle, content) {
        notifications.push({ title, subtitle, content });
      },
    },
    $httpClient: {
      post(opts, callback) {
        requests.push(clone(opts));
        let result;
        try {
          result = options.handler ? options.handler(clone(opts), requests.length, { storage }) : { status: 500, body: '' };
        } catch (error) {
          result = { error: error && error.message ? error.message : String(error) };
        }
        if (result && result.error) {
          setImmediate(() => callback(result.error, undefined, undefined));
          return;
        }
        const status = result && result.status !== undefined ? result.status : 200;
        const body = result && result.body !== undefined ? result.body : '';
        const text = typeof body === 'string' ? body : JSON.stringify(body);
        setImmediate(() => callback(null, { status, headers: { 'content-type': 'application/json' } }, text));
      },
    },
    // Loon executes a setTimeout callback once; tests only need the ordering.
    setTimeout: (fn, _delay, ...args) => setImmediate(() => fn(...args)),
    $done: arg => {
      doneCalls += 1;
      doneArgs = arg;
      if (doneCalls === 1) resolveDone(arg);
    },
  };

  if (options.request !== undefined) context.$request = options.request;

  try {
    const sandbox = vm.createContext(context);
    new vm.Script(SCRIPT_SOURCE, { filename: SCRIPT_PATH }).runInContext(sandbox);
  } catch (error) {
    rejectDone(error);
  }

  return {
    storage,
    notifications,
    requests,
    logs,
    get doneCalls() {
      return doneCalls;
    },
    get doneArgs() {
      return doneArgs;
    },
    done: withTimeout(donePromise, 3000, options.label || 'pdddk'),
  };
}

function stateOf(run) {
  const raw = run.storage.get(STATE_KEY);
  return raw ? JSON.parse(raw) : null;
}

function jsonResult(value) {
  return { status: 200, body: JSON.stringify(value) };
}

function indexPayload({ point, days, btn, status, isDraw = false }) {
  return {
    success: true,
    result: {
      point,
      signIn: {
        signBtnStatus: btn,
        signInStatus: days,
        sevenSignItemList: [
          { todayItem: true, status, isDraw },
        ],
      },
    },
  };
}

test('captures web login headers into Loon persistent storage', async () => {
  const run = runPdddk({
    request: {
      url: WEB_URL,
      headers: {
        Cookie: 'pdd_user_id=123456; pdd_user_uin=uin-1; PDDAccessToken=token-old; api_uid=abc; web_extra=new',
        AccessToken: 'token-new',
        'Anti-Token': ANTI + 'new',
        'User-Agent': BASE_STATE.ua,
        Referer: 'https://m.pinduoduo.net/tandy_vase.html?__rp_name=xbrand_points_landing&from=test',
      },
    },
    label: 'header capture',
  });

  await run.done;
  const state = stateOf(run);
  assert.equal(run.doneCalls, 1);
  assert.deepEqual(clone(run.doneArgs), {});
  assert.equal(run.requests.length, 0);
  assert.equal(state.token, 'token-new');
  assert.equal(state.uid, '123456');
  assert.equal(state.uin, 'uin-1');
  assert.equal(state.cookies.PDDAccessToken, 'token-new');
  assert.equal(state.cookies.web_extra, 'new');
  assert.equal(state.antiToken, ANTI + 'new');
  assert.equal(state.ua, BASE_STATE.ua);
  assert.match(state.pageUrl, /xbrand_points_landing.*from=test/);
  assert.ok(state.updatedAt > 1700000000000);
  assert.deepEqual(run.notifications, [{
    title: '拼多多打卡',
    subtitle: 'CK 获取成功',
    content: '登录凭证已自动保存，每日自动打卡',
  }]);
  assert.ok(run.logs.some(line => line.includes('anti-token=有')));
});

test('keeps API-host cookies in the apiCookies bucket', async () => {
  const run = runPdddk({
    request: {
      url: 'https://api.pinduoduo.com/api/neptune/random?pdduid=0',
      headers: {
        Cookie: 'api_uid=api-only; pdd_user_id=999',
        AccessToken: 'token-api',
        'Anti-Token': ANTI,
        'User-Agent': 'should-not-be-saved-for-api-host',
      },
    },
    label: 'api capture',
  });

  await run.done;
  const state = stateOf(run);
  assert.equal(state.token, 'token-api');
  assert.equal(state.uid, undefined);
  assert.equal(state.ua, undefined);
  assert.deepEqual(state.apiCookies, { api_uid: 'api-only', pdd_user_id: '999' });
  assert.deepEqual(state.cookies, { PDDAccessToken: 'token-api' });
});

test('updates an existing token and notifies CK updated', async () => {
  const updated = clone(BASE_STATE);
  updated.token = 'token-newer';
  updated.cookies.PDDAccessToken = 'token-newer';
  updated.antiToken = ANTI + 'v2';
  const run = runPdddk({
    initialStorage: { [STATE_KEY]: JSON.stringify(BASE_STATE) },
    request: {
      url: WEB_URL,
      headers: {
        Cookie: 'pdd_user_id=123456; pdd_user_uin=uin-1; PDDAccessToken=token-newer; api_uid=web-api-uid',
        AccessToken: 'token-newer',
        'Anti-Token': updated.antiToken,
      },
    },
    label: 'token refresh',
  });

  await run.done;
  const state = stateOf(run);
  assert.equal(state.token, 'token-newer');
  assert.equal(state.antiToken, updated.antiToken);
  assert.deepEqual(run.notifications, [{
    title: '拼多多打卡',
    subtitle: 'CK 已更新',
    content: '已捕获新的登录凭证',
  }]);
});

test('scheduled run without credentials does not call the network', async () => {
  const run = runPdddk({ label: 'empty state' });
  await run.done;
  assert.equal(run.requests.length, 0);
  assert.deepEqual(clone(run.doneArgs), {});
  assert.equal(run.notifications[0].subtitle, '未获取到 CK');
  assert.match(run.notifications[0].content, /百亿补贴会员/);
});

test('scheduled run reports an incomplete credential pair', async () => {
  for (const [state, missing] of [[{ token: 'token-only' }, 'pdd_user_id'], [{ uid: '123456' }, 'PDDAccessToken']]) {
    const run = runPdddk({
      initialStorage: { [STATE_KEY]: JSON.stringify(state) },
      label: `incomplete ${missing}`,
    });
    await run.done;
    assert.equal(run.requests.length, 0);
    assert.equal(run.notifications[0].subtitle, 'CK 不完整');
    assert.ok(run.notifications[0].content.includes(missing));
  }
});

test('already-signed day reports points without posting manual_sign', async () => {
  const run = runPdddk({
    initialStorage: { [STATE_KEY]: JSON.stringify(BASE_STATE) },
    handler: () => jsonResult(indexPayload({ point: 88, days: 5, btn: 1, status: 1 })),
    label: 'already signed',
  });

  await run.done;
  assert.equal(run.requests.length, 1);
  const req = run.requests[0];
  assert.equal(req.url, API_URL + '/brand-burberry/bybt_point/index?pdduid=123456');
  assert.equal(req.timeout, 20000);
  assert.equal(req['auto-cookie'], false);
  assert.equal(req['auto-redirect'], false);
  assert.equal(req.method, 'POST');
  assert.equal(req.headers['anti-token'], ANTI);
  assert.equal(req.headers['p-mode'], '1');
  assert.equal(req.headers.Origin, 'https://m.pinduoduo.net');
  assert.equal(req.headers.Referer, BASE_STATE.pageUrl);
  assert.equal(req.headers['User-Agent'], BASE_STATE.ua);
  assert.match(req.headers.Cookie, /(?:^|; )PDDAccessToken=token-old(?:; |$)/);
  assert.match(req.headers.Cookie, /(?:^|; )pdd_user_id=123456(?:; |$)/);
  assert.match(req.headers.Cookie, /(?:^|; )pdd_user_uin=uin-1(?:; |$)/);
  assert.deepEqual(JSON.parse(req.body), { access_from: 'home', isPostRisk: true });

  assert.deepEqual(run.notifications, [{
    title: '拼多多打卡',
    subtitle: '今日已打卡',
    content: '积分：88\n连续打卡：5 天',
  }]);
  const state = stateOf(run);
  assert.equal(state.lastResult, 'signed');
  assert.equal(state.lastRunDate, localToday());
  assert.equal(run.doneCalls, 1);
});

test('can-sign day posts manual_sign, re-reads index, and reports the point delta', async () => {
  let indexCalls = 0;
  const run = runPdddk({
    initialStorage: { [STATE_KEY]: JSON.stringify(BASE_STATE) },
    handler: opts => {
      if (opts.url.includes('/bybt_point/index')) {
        indexCalls += 1;
        return jsonResult(indexCalls === 1
          ? indexPayload({ point: 100, days: 4, btn: 0, status: 0 })
          : indexPayload({ point: 110, days: 5, btn: 1, status: 1 }));
      }
      if (opts.url.includes('/bybt_point/manual_sign')) {
        return jsonResult({ success: true, result: { toast: '打卡成功，积分 +10' } });
      }
      throw new Error('unexpected URL: ' + opts.url);
    },
    label: 'successful checkin',
  });

  await run.done;
  assert.equal(run.requests.length, 3);
  assert.match(run.requests[0].url, /\/bybt_point\/index\?pdduid=123456$/);
  assert.match(run.requests[1].url, /\/bybt_point\/manual_sign\?pdduid=123456$/);
  assert.match(run.requests[2].url, /\/bybt_point\/index\?pdduid=123456$/);
  assert.deepEqual(JSON.parse(run.requests[1].body), { is_draw: false, isPostRisk: true });
  assert.equal(run.requests[1].headers['anti-token'], ANTI);
  assert.match(run.requests[1].headers.Cookie, /PDDAccessToken=token-old/);

  assert.deepEqual(run.notifications, [{
    title: '拼多多打卡',
    subtitle: '拼多多打卡成功',
    content: '打卡成功，积分 +10\n积分：100 → 110（+10）\n连续打卡：5 天',
  }]);
  const state = stateOf(run);
  assert.equal(state.lastResult, 'signed');
  assert.equal(state.lastRunDate, localToday());
  assert.equal(run.doneCalls, 1);
  assert.equal(run.doneArgs && Object.keys(run.doneArgs).length, 0);
});

test('draw day is skipped and never auto-drawn', async () => {
  const run = runPdddk({
    initialStorage: { [STATE_KEY]: JSON.stringify(BASE_STATE) },
    handler: () => jsonResult(indexPayload({ point: 100, days: 4, btn: 2, status: 2, isDraw: true })),
    label: 'draw day',
  });

  await run.done;
  assert.equal(run.requests.length, 1);
  assert.equal(run.notifications[0].subtitle, '今日为打卡抽奖日');
  assert.match(run.notifications[0].content, /^已跳过，不自动抽奖/);
  assert.equal(stateOf(run).lastResult, 'draw');
});

test('expired credential stops after index and asks for a fresh capture', async () => {
  const run = runPdddk({
    initialStorage: { [STATE_KEY]: JSON.stringify(BASE_STATE) },
    handler: () => jsonResult({ success: false, error_code: 40001, error_msg: '登录已过期' }),
    label: 'auth failure',
  });

  await run.done;
  assert.equal(run.requests.length, 1);
  assert.equal(run.notifications[0].subtitle, '拼多多 CK 已失效');
  assert.match(run.notifications[0].content, /自动捕获新的 CK/);
  assert.equal(stateOf(run).lastResult, undefined);
});

test('risk-control response is reported with its error code and message', async () => {
  const run = runPdddk({
    initialStorage: { [STATE_KEY]: JSON.stringify(BASE_STATE) },
    handler: () => jsonResult({ success: false, error_code: 54001, error_msg: '操作频繁，请稍后再试' }),
    label: 'risk control',
  });

  await run.done;
  assert.equal(run.notifications[0].subtitle, '打卡被风控');
  assert.equal(run.notifications[0].content, '错误码：54001\n操作频繁，请稍后再试');
});

test('transport error is caught and still releases the script with $done', async () => {
  const run = runPdddk({
    initialStorage: { [STATE_KEY]: JSON.stringify(BASE_STATE) },
    handler: () => ({ error: 'network down' }),
    label: 'transport failure',
  });

  await run.done;
  assert.deepEqual(run.notifications, [{
    title: '拼多多打卡',
    subtitle: '打卡失败',
    content: '网络请求失败：network down',
  }]);
  assert.equal(run.doneCalls, 1);
});

test('duplicate manual_sign response is treated as already signed', async () => {
  const run = runPdddk({
    initialStorage: { [STATE_KEY]: JSON.stringify(BASE_STATE) },
    handler: opts => {
      if (opts.url.includes('/bybt_point/index')) {
        return jsonResult(indexPayload({ point: 100, days: 4, btn: 0, status: 0 }));
      }
      return jsonResult({ success: false, error_code: 50000, error_msg: '今日已打卡，请勿重复操作' });
    },
    label: 'duplicate sign',
  });

  await run.done;
  assert.equal(run.requests.length, 2);
  assert.equal(run.notifications[0].subtitle, '今日已打卡');
  assert.equal(run.notifications[0].content, '积分：100\n连续打卡：4 天\n今日已打卡，请勿重复操作');
  const state = stateOf(run);
  assert.equal(state.lastResult, 'signed');
  assert.equal(state.lastRunDate, localToday());
});

test('refreshes the token from a new web Cookie header when AccessToken is absent', async () => {
  const run = runPdddk({
    initialStorage: { [STATE_KEY]: JSON.stringify(BASE_STATE) },
    request: {
      url: WEB_URL,
      headers: {
        Cookie: 'pdd_user_id=123456; pdd_user_uin=uin-1; PDDAccessToken=token-cookie-new; api_uid=web-api-uid',
        'Anti-Token': ANTI,
        'User-Agent': BASE_STATE.ua,
      },
    },
    label: 'cookie-only token refresh',
  });

  await run.done;
  const state = stateOf(run);
  assert.equal(state.token, 'token-cookie-new');
  assert.equal(state.cookies.PDDAccessToken, 'token-cookie-new');
  assert.equal(state.cookies.pdd_user_id, '123456');
  assert.equal(run.notifications[0].subtitle, 'CK 已更新');
});

test('ignores PDDAccessToken cookies from the API host', async () => {
  const run = runPdddk({
    initialStorage: { [STATE_KEY]: JSON.stringify(BASE_STATE) },
    request: {
      url: 'https://api.pinduoduo.com/api/neptune/random?pdduid=0',
      headers: {
        Cookie: 'PDDAccessToken=api-token-should-not-win; api_uid=api-only',
        'Anti-Token': ANTI,
      },
    },
    label: 'api host cookie token ignored',
  });

  await run.done;
  const state = stateOf(run);
  assert.equal(state.token, BASE_STATE.token);
  assert.equal(state.cookies.PDDAccessToken, BASE_STATE.cookies.PDDAccessToken);
  assert.equal(state.apiCookies.PDDAccessToken, 'api-token-should-not-win');
  assert.equal(run.notifications.length, 0);
});

test('null or empty sign-in fields are not treated as a signable day', async () => {
  const run = runPdddk({
    initialStorage: { [STATE_KEY]: JSON.stringify(BASE_STATE) },
    handler: () => jsonResult({
      success: true,
      result: {
        point: 100,
        signIn: {
          signBtnStatus: null,
          signInStatus: '',
          sevenSignItemList: [{ todayItem: true, status: null }],
        },
      },
    }),
    label: 'malformed sign-in fields',
  });

  await run.done;
  assert.equal(run.requests.length, 1);
  assert.equal(run.notifications[0].subtitle, '今日暂不可打卡');
  assert.equal(run.doneCalls, 1);
});

test('reports a storage failure instead of claiming the CK was saved', async () => {
  const run = runPdddk({
    initialStorage: { [STATE_KEY]: JSON.stringify(BASE_STATE) },
    failWrites: true,
    request: {
      url: WEB_URL,
      headers: {
        Cookie: 'pdd_user_id=123456; pdd_user_uin=uin-1; PDDAccessToken=token-new; api_uid=web-api-uid',
        AccessToken: 'token-new',
        'Anti-Token': ANTI,
      },
    },
    label: 'capture write failure',
  });

  await run.done;
  assert.equal(run.doneCalls, 1);
  assert.deepEqual(run.notifications, [{
    title: '拼多多打卡',
    subtitle: 'CK 保存失败',
    content: '登录凭证已捕获，但写入 Loon 本地存储失败，请重试',
  }]);
});

test('cron keeps credentials captured while the run is in flight', async () => {
  const run = runPdddk({
    initialStorage: { [STATE_KEY]: JSON.stringify(BASE_STATE) },
    handler: (opts, index, api) => {
      assert.equal(index, 1);
      const fresh = JSON.parse(api.storage.get(STATE_KEY));
      fresh.token = 'token-captured-midrun';
      fresh.cookies.PDDAccessToken = 'token-captured-midrun';
      fresh.updatedAt = 1800000000000;
      api.storage.set(STATE_KEY, JSON.stringify(fresh));
      return jsonResult(indexPayload({ point: 88, days: 5, btn: 1, status: 1 }));
    },
    label: 'concurrent capture during cron',
  });

  await run.done;
  const state = stateOf(run);
  assert.equal(state.token, 'token-captured-midrun');
  assert.equal(state.cookies.PDDAccessToken, 'token-captured-midrun');
  assert.equal(state.lastResult, 'signed');
  assert.equal(state.lastRunDate, localToday());
  assert.equal(run.notifications[0].subtitle, '今日已打卡');
});

test('HTTP error page from index is reported as a failure, not as a signable state', async () => {
  const run = runPdddk({
    initialStorage: { [STATE_KEY]: JSON.stringify(BASE_STATE) },
    handler: () => ({ status: 502, body: '<html>Bad Gateway</html>' }),
    label: 'index http error',
  });

  await run.done;
  assert.equal(run.requests.length, 1);
  assert.deepEqual(run.notifications, [{
    title: '拼多多打卡',
    subtitle: '打卡失败',
    content: 'HTTP 502',
  }]);
  assert.equal(stateOf(run).lastResult, undefined);
  assert.equal(run.doneCalls, 1);
});

test('non-object JSON from index is rejected instead of being treated as an unknown state', async () => {
  const run = runPdddk({
    initialStorage: { [STATE_KEY]: JSON.stringify(BASE_STATE) },
    handler: () => jsonResult([]),
    label: 'index non-object json',
  });

  await run.done;
  assert.equal(run.requests.length, 1);
  assert.equal(run.notifications[0].subtitle, '打卡失败');
  assert.equal(run.notifications[0].content, '响应格式异常');
});

test('manual_sign empty response object is never reported as a successful check-in', async () => {
  const run = runPdddk({
    initialStorage: { [STATE_KEY]: JSON.stringify(BASE_STATE) },
    handler: opts => {
      if (opts.url.includes('/bybt_point/index')) {
        return jsonResult(indexPayload({ point: 100, days: 4, btn: 0, status: 0 }));
      }
      return jsonResult({});
    },
    label: 'manual_sign ambiguous response',
  });

  await run.done;
  assert.equal(run.requests.length, 2);
  assert.deepEqual(run.notifications, [{
    title: '拼多多打卡',
    subtitle: '打卡失败',
    content: '响应格式异常',
  }]);
  assert.equal(stateOf(run).lastResult, undefined);
  assert.equal(run.doneCalls, 1);
});

test('manual_sign envelope without the success flag is accepted when it carries a result object', async () => {
  const run = runPdddk({
    initialStorage: { [STATE_KEY]: JSON.stringify(BASE_STATE) },
    handler: opts => {
      if (opts.url.includes('/bybt_point/index')) {
        return jsonResult(indexPayload({ point: 100, days: 4, btn: 0, status: 0 }));
      }
      return jsonResult({ error_code: 0, result: { toast: '打卡成功' } });
    },
    label: 'manual_sign result-only envelope',
  });

  await run.done;
  assert.equal(run.requests.length, 3);
  assert.equal(run.notifications[0].subtitle, '拼多多打卡成功');
  assert.match(run.notifications[0].content, /^打卡成功/);
  assert.equal(stateOf(run).lastResult, 'signed');
});

test('manual_sign HTTP 500 JSON error is reported with its code and message', async () => {
  const run = runPdddk({
    initialStorage: { [STATE_KEY]: JSON.stringify(BASE_STATE) },
    handler: opts => {
      if (opts.url.includes('/bybt_point/index')) {
        return jsonResult(indexPayload({ point: 100, days: 4, btn: 0, status: 0 }));
      }
      return { status: 500, body: JSON.stringify({ success: false, error_code: 50001, error_msg: '系统繁忙，请稍后再试' }) };
    },
    label: 'manual_sign http 500',
  });

  await run.done;
  assert.equal(run.requests.length, 2);
  assert.deepEqual(run.notifications, [{
    title: '拼多多打卡',
    subtitle: '打卡失败',
    content: '错误码：50001\n系统繁忙，请稍后再试',
  }]);
  assert.equal(stateOf(run).lastResult, undefined);
});

test('failed post-sign refresh keeps the pre-sign summary instead of claiming unverified points', async () => {
  let indexCalls = 0;
  const run = runPdddk({
    initialStorage: { [STATE_KEY]: JSON.stringify(BASE_STATE) },
    handler: opts => {
      if (opts.url.includes('/bybt_point/index')) {
        indexCalls += 1;
        return indexCalls === 1
          ? jsonResult(indexPayload({ point: 100, days: 4, btn: 0, status: 0 }))
          : { status: 503, body: '<html>Service Unavailable</html>' };
      }
      return jsonResult({ success: true, result: { toast: '打卡成功' } });
    },
    label: 'refresh failure after sign',
  });

  await run.done;
  assert.equal(run.requests.length, 3);
  assert.deepEqual(run.notifications, [{
    title: '拼多多打卡',
    subtitle: '拼多多打卡成功',
    content: '打卡成功\n积分：100\n连续打卡：4 天',
  }]);
  assert.equal(stateOf(run).lastResult, 'signed');
});

test('captures ETag from the request header or cookie and forwards it on API calls', async () => {
  const fromHeader = runPdddk({
    initialStorage: { [STATE_KEY]: JSON.stringify(BASE_STATE) },
    request: {
      url: WEB_URL,
      headers: {
        Cookie: 'pdd_user_id=123456; pdd_user_uin=uin-1; PDDAccessToken=token-old; api_uid=web-api-uid',
        'Anti-Token': ANTI,
        ETag: 'header-etag-1',
      },
    },
    label: 'etag header capture',
  });
  await fromHeader.done;
  assert.equal(stateOf(fromHeader).etag, 'header-etag-1');

  const fromCookie = runPdddk({
    initialStorage: { [STATE_KEY]: JSON.stringify(BASE_STATE) },
    request: {
      url: WEB_URL,
      headers: {
        Cookie: 'pdd_user_id=123456; pdd_user_uin=uin-1; PDDAccessToken=token-old; ETag=cookie-etag-1',
        'Anti-Token': ANTI,
      },
    },
    label: 'etag cookie capture',
  });
  await fromCookie.done;
  assert.equal(stateOf(fromCookie).etag, 'cookie-etag-1');

  const withEtag = JSON.parse(JSON.stringify(BASE_STATE));
  withEtag.etag = 'header-etag-2';
  const cron = runPdddk({
    initialStorage: { [STATE_KEY]: JSON.stringify(withEtag) },
    handler: () => jsonResult(indexPayload({ point: 88, days: 5, btn: 1, status: 1 })),
    label: 'etag forwarded',
  });
  await cron.done;
  assert.equal(cron.requests[0].headers.ETag, 'header-etag-2');
});

test('falls back to a legacy ETag cookie stored in state when no top-level etag exists', async () => {
  const legacy = JSON.parse(JSON.stringify(BASE_STATE));
  legacy.cookies.ETag = 'legacy-cookie-etag';
  const run = runPdddk({
    initialStorage: { [STATE_KEY]: JSON.stringify(legacy) },
    handler: () => jsonResult(indexPayload({ point: 88, days: 5, btn: 1, status: 1 })),
    label: 'legacy etag cookie',
  });

  await run.done;
  assert.equal(run.requests[0].headers.ETag, 'legacy-cookie-etag');
});

test('corrupted non-object storage is ignored and can be rebuilt by a later capture', async () => {
  const cron = runPdddk({
    initialStorage: { [STATE_KEY]: '[]' },
    label: 'array state cron',
  });
  await cron.done;
  assert.equal(cron.requests.length, 0);
  assert.equal(cron.notifications[0].subtitle, '未获取到 CK');

  const capture = runPdddk({
    initialStorage: { [STATE_KEY]: '[1,2,3]' },
    request: {
      url: WEB_URL,
      headers: {
        Cookie: 'pdd_user_id=123456; PDDAccessToken=token-fresh; pdd_user_uin=uin-1',
        'Anti-Token': ANTI,
      },
    },
    label: 'array state capture',
  });
  await capture.done;
  const state = stateOf(capture);
  assert.equal(Array.isArray(state), false);
  assert.equal(state.token, 'token-fresh');
  assert.equal(state.uid, '123456');
});
