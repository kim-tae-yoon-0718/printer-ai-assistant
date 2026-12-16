// #@title 복합기 케어 기본 모드와 완전 구현 모드의 HTTP 통합 검사
// #@markdown 내 컴퓨터에서만 임시 서버를 열어 선택 상담, 설명서, 두 모델의 연결 방식과 공용 질문 한도를 확인합니다. 실제 AI는 호출하지 않습니다.
'use strict'; // 선언하지 않은 변수에 값을 대입하면 중단합니다.
const test = require('node:test'); // Node 내장 테스트 실행기를 사용합니다.
const assert = require('node:assert/strict'); // 실제 응답과 기대값을 비교합니다.
const { createServer } = require('node:http'); // 모델 서버와 같은 형식으로 응답하는 임시 서버를 만듭니다.
const { once } = require('node:events'); // 포트가 열릴 때까지 기다립니다.
const { randomBytes } = require('node:crypto'); // 검사에만 쓸 일회용 연결 키를 만듭니다.
const { createWebV4 } = require('../server.cjs'); // 실제 앱의 HTTP 서버를 실행합니다.
const environment = { product_model: 'L6490', client_device: '노트북', os_family: 'Windows', os_version: '11', connection_method: 'usb' }; // 사용자가 입력할 예시 기기 정보입니다.

async function listen(t, server) { // 다른 앱과 충돌하지 않도록 빈 포트를 자동으로 배정받습니다.
  server.listen(0, '127.0.0.1'); // 외부에서 접속할 수 없도록 로컬 주소만 사용합니다.
  await once(server, 'listening'); // 실제로 연결할 수 있는 상태인지 확인합니다.
  t.after(() => new Promise(resolve => server.close(resolve))); // 검사 성공 여부에 관계없이 서버와 사용량 저장소를 닫습니다.
  return 'http://127.0.0.1:' + server.address().port; // 이 검사에서만 사용할 주소를 반환합니다.
} // 임시 서버 준비를 마칩니다.

function client(origin) { // 브라우저 한 개에 해당하는 상담 세션을 유지합니다.
  let cookie = ''; // 처음에는 저장한 쿠키가 없습니다.
  return async (path, data, expected = 200) => { // 상태 조회는 GET, 나머지 작업은 POST로 전송합니다.
    const headers = { origin, cookie, 'Content-Type': 'application/json' }; // 웹앱의 출처와 세션을 함께 보냅니다.
    const res = await fetch(origin + path, { method: data === undefined ? 'GET' : 'POST', headers, body: JSON.stringify(data), redirect: 'error' }); // 지정한 로컬 앱에만 요청합니다.
    const result = await res.json(); // 화면에 제공되는 응답을 읽습니다.
    assert.equal(res.status, expected, path + ' · ' + (result.error || res.status)); // 오류가 발생하면 실패한 경로를 표시합니다.
    if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0]; // 다음 요청에서 새 세션을 이어갑니다.
    return result; // 화면의 선택 항목이나 답변을 검사에 사용합니다.
  }; // 세션별 요청 도구를 반환합니다.
} // 브라우저 역할을 준비했습니다.

test('기본 모드에서 제품과 문의를 고르면 설명서 그림이 있는 저장 답변을 받으며 자유 대화는 차단된다', async t => { // 실제 선택 상담 흐름을 확인합니다.
  const api = client(await listen(t, createWebV4({}))); // 환경 변수와 별개로 기본 모드를 시작합니다.
  const status = await api('/api/status'); // 첫 화면의 사용 가능 기능을 확인합니다.
  assert.equal(status.mode, 'basic'); // 별도 설정 없이 기본 모드에서 시작합니다.
  assert.equal(status.manualReady, true); // 제품 설명서가 포함되었는지 확인합니다.
  assert.deepEqual(status.models, { sol: false, qwen: false }); // 두 모델 모두 비활성 상태입니다.
  let screen = await api('/api/choice/start', {}); // 새 상담을 엽니다.
  assert.equal(screen.kind, 'product'); // 제품을 먼저 고를 수 있어야 합니다.
  for (const id of ['PRODUCT:L6490 Series', 'CATEGORY:parts', 'SCENARIO:A-S0014']) { // 제품과 부품 분야, 첫 문의 순으로 선택합니다.
    assert.ok(screen.options.some(option => option.id === id), id); // 현재 화면에 보이는 버튼만 누릅니다.
    screen = await api('/api/choice/choose', { screen_id: screen.id, choice_id: id }); // 직전 응답의 화면 번호로 다음 단계를 요청합니다.
  } // 선택 상담의 답변 화면에 도착합니다.
  assert.equal(screen.kind, 'answer'); // 저장 답변이 열렸는지 검사합니다.
  assert.ok(screen.answer.trim()); // 답변 본문이 비어 있으면 실패합니다.
  assert.ok(screen.pages.includes(14) && screen.visuals.includes(14)); // 해당 쪽의 PDF 링크와 삽화를 모두 제공해야 합니다.
  for (const model of ['sol', 'qwen']) { // 두 모델에 대해 각각 검사합니다.
    const blocked = await api('/api/free/start', { model, environment }, 403); // 모델 연결은 기본 모드에서 허용하지 않습니다.
    assert.equal(blocked.code, 'basic_mode'); // 차단 원인이 실행 모드인지 구분합니다.
  } // 연결 검사 완료입니다.
  await api('/api/free/message', { message: '기기 정보 확인' }, 403); // 메시지 전송도 차단해야 합니다.
  assert.equal((await api('/api/status')).quota.remaining, status.quota.remaining); // 선택 상담과 거절된 요청은 횟수를 소모하지 않습니다.
}); // 기본 모드 검사 종료입니다.

test('상담 화면, 글꼴, 삽화와 PDF 부분 읽기가 모두 동작한다', async t => { // 브라우저가 요청할 자료를 실제로 읽습니다.
  const url = await listen(t, createWebV4({})); // 별도 기본 모드 서버를 시작합니다.
  const page = await fetch(url, { redirect: 'error' }); // 앱의 시작 화면을 받습니다.
  const html = await page.text(); // 원본 화면의 파일 연결을 확인합니다.
  for (const path of ['/app_v4.js', '/styles_v2.css', '/styles_v4.css', '/pretendard-variable-v1.3.9.woff2', '/assets/page_014.jpg']) { // 화면에 필요한 정적 자산을 순회합니다.
    if (!path.endsWith('.jpg')) assert.ok(html.includes(path), path); // 삽화는 상담 도중 불러오므로 HTML에는 나머지만 있어야 합니다.
    const asset = await fetch(url + path, { redirect: 'error' }); // 다운로드 주소가 로컬 앱에서 작동해야 합니다.
    assert.equal(asset.status, 200, path); // 누락된 파일을 구분합니다.
    assert.ok((await asset.arrayBuffer()).byteLength > 0, path); // 빈 파일이 아닌지 검사합니다.
  } // 화면 자료 검사 완료입니다.
  const manual = '/manual/epson_l6490_l6460_ko_NPD6592-03.pdf'; // 상담에서 연결되는 설명서입니다.
  assert.ok(html.includes(manual)); // 상단 설명서 링크가 실제 파일을 가리키는지 확인합니다.
  const partial = await fetch(url + manual, { headers: { Range: 'bytes=0-4' }, redirect: 'error' }); // PDF의 첫 다섯 바이트만 읽습니다.
  assert.equal(partial.status, 206); // 전체 전송 대신 요청 범위만 전송해야 합니다.
  assert.match(partial.headers.get('content-range'), /^bytes 0-4\/\d+$/); // 브라우저가 문서 크기와 읽은 범위를 확인할 수 있습니다.
  assert.equal(await partial.text(), '%PDF-'); // 실제 PDF 형식인지 확인합니다.
  const invalid = await fetch(url + manual, { headers: { Range: 'bytes=8-3' }, redirect: 'error' }); // 잘못된 범위를 요청합니다.
  assert.equal(invalid.status, 416); // 시작 위치가 끝보다 크면 요청을 거부해야 합니다.
  await invalid.text(); // 오류 본문까지 읽고 연결을 정리합니다.
}); // 화면과 문서 검사 종료입니다.

test('완전 구현 모드에서 Sol과 27B의 세션은 분리되고 질문 10회는 공유된다', async t => { // 유료 서비스 없이 두 모델의 전송 규약을 검사합니다.
  const key = randomBytes(24).toString('hex'); // 운영 설정을 읽지 않고 테스트 전용 연결 키를 만듭니다.
  const sessions = new Map(); // 모델 서버에 연결된 세션별 공급자 이름을 기록합니다.
  const calls = []; // 실제 전달된 질문과 순서를 비교합니다.
  const mock = createServer(async (req, res) => { // 로컬 모형 서버에서 원본 연결 규약대로 응답합니다.
    const send = (data, status = 200) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data)); // JSON으로 결과를 반환합니다.
    if (req.headers['x-mfp-gateway-key'] !== key) return send({}, 403); // 앱이 올바른 연결 키를 전달해야 합니다.
    if (req.method === 'GET' && req.url === '/api/status') return send({ free: { openai: { ready: true }, vllm: { ready: true } } }); // 두 모델의 준비 상태를 알립니다.
    if (req.method !== 'POST') return send({}, 405); // 나머지 동작은 POST 요청만 받습니다.
    const chunks = []; // 요청 본문을 받습니다.
    for await (const part of req) chunks.push(part); // 전송이 완료될 때까지 바이트를 모읍니다.
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8')); // 세션 정보 또는 질문을 읽습니다.
    if (req.url === '/api/free/sessions') { // 새 자유 대화의 공급자와 장치 정보를 받습니다.
      const id = 'local_' + randomBytes(16).toString('hex'); // 원본 서버와 같은 형식의 임시 세션을 발급합니다.
      sessions.set(id, body); // 세션별로 전달된 공급자와 기기를 기억합니다.
      return send({ session_id: id, backend: body.backend }); // 공개 화면에는 서버가 만든 쿠키만 전달됩니다.
    } // 세션 개설을 마칩니다.
    const path = /^\/api\/free\/sessions\/(local_[a-f0-9]{32})\/(messages|close)$/.exec(req.url); // 실제 메시지 및 종료 경로를 구분합니다.
    if (!path || !sessions.has(path[1])) return send({}, 404); // 발급한 세션만 처리합니다.
    if (path[2] === 'close') return send({ closed: sessions.delete(path[1]) }); // 마감 시 연결을 정리합니다.
    const session = sessions.get(path[1]); // 질문을 보낸 모델 세션을 찾습니다.
    calls.push({ ...session, ...body }); // 모델별 전달 자료를 검증할 수 있게 남깁니다.
    send({ turn_number: body.turn_number, answer: session.backend + ' [근거 ID: 예시; 매뉴얼 인쇄 쪽 14]', display_status: 'ok' }); // 쪽수 추출을 위한 예시 답변입니다.
  }); // 로컬 모형 서버 준비 완료입니다.
  const backend = await listen(t, mock); // 임시 모델 서버의 로컬 주소를 받습니다.
  const app = await listen(t, createWebV4({ MFP_MODE: 'full', MFP_FREE_BACKEND_URL: backend, MFP_GATEWAY_KEY: key })); // 두 서버를 로컬에서 연결합니다.
  const clients = [client(app), client(app)]; // 각각 다른 쿠키를 쓰는 이용자 두 명을 만듭니다.
  const status = await clients[0]('/api/status'); // 두 모델의 연결과 질문 한도를 확인합니다.
  assert.equal(status.mode, 'full'); // 완전 구현 모드인지 확인합니다.
  assert.deepEqual(status.models, { sol: true, qwen: true }); // 두 공급자가 각 화면 버튼에 대응해야 합니다.
  for (const [i, model] of ['sol', 'qwen'].entries()) { // 이용자마다 다른 모델로 상담을 엽니다.
    const session = await clients[i]('/api/free/start', { model, environment }); // 실제 앱에 기기 정보를 전달합니다.
    assert.equal(session.quota.remaining, 10); // 세션 시작은 질문 수에 포함되지 않습니다.
  } // 두 개의 상담 세션을 준비했습니다.
  for (let i = 0; i < 10; i++) { // 두 세션에서 한 번씩 번갈아 질문합니다.
    const backend = ['openai', 'vllm'][i % 2]; // Sol과 27B가 연결될 대상입니다.
    const message = '테스트 질문 ' + (i + 1); // 질문마다 다른 문장을 보냅니다.
    const result = await clients[i % 2]('/api/free/message', { message }); // 실제 웹앱의 메시지 경로를 사용합니다.
    assert.deepEqual(calls[i], { backend, environment, message, turn_number: Math.floor(i / 2) + 1 }); // 모델 경로와 대화별 순서, 기기 정보를 확인합니다.
    assert.ok(result.answer.startsWith(backend)); // 응답이 올바른 세션으로 전달돼야 합니다.
    assert.deepEqual(result.pages, [14]); // 원문 출처에서 화면에 연결할 쪽수를 추출합니다.
    assert.equal(result.quota.remaining, 9 - i); // 공용 질문 수가 한 번에 하나씩 줄어야 합니다.
  } // 공용 10회를 모두 사용했습니다.
  const denied = await clients[0]('/api/free/message', { message: '추가 질문' }, 423); // 마감 뒤 첫 번째 이용자가 재시도합니다.
  assert.equal(denied.code, 'quota_closed'); // 차단 사유는 회차 종료입니다.
  assert.equal((await clients[1]('/api/status')).quota.open, false); // 다른 이용자에게도 마감 상태가 적용됩니다.
  assert.equal(calls.length, 10); // 추가 질문이 모델에 도달하지 않았는지 확인합니다.
}); // 완전 구현 모드 검사 종료입니다.
