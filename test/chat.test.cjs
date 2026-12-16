// #@title 자유 대화 로컬 검색과 모델 요청 검증 v1
// #@markdown 외부 연결이나 실제 키 없이 요청 형식, 인용, 보류 동작을 확인합니다.
'use strict'; // 테스트 코드에서도 잘못된 변수 사용을 막습니다.
const test = require('node:test'); // Node 내장 시험 도구를 사용합니다.
const assert = require('node:assert/strict'); // 형식과 값이 정확히 일치하는지 확인합니다.
const fs = require('node:fs'); // 임시 설명서 자료를 시험에 사용합니다.
const os = require('node:os'); // 운영체제 임시 폴더를 찾습니다.
const path = require('node:path'); // 운영체제별 경로를 만듭니다.
const { createChat } = require('../src/chat.cjs'); // 실제 서비스와 같은 공개판 모듈입니다.
const catalog = { scenarios: [ // 원본 평가셋을 사용하지 않고 작은 가상 자료를 준비합니다.
  { title: '용지 크기 설정', cases: [{ situation: 'Windows', answer: { kind: 'summary', text: '용지 크기를 확인하세요.', source_pages: [42] } }] }, // 검색 가능한 안내입니다.
  { title: '팩스 송신', cases: [{ answer: { kind: 'reference', text: '참조', source_pages: [45] } }] }, // 설명서 위치만 있는 자료입니다.
] }; // 가상 카탈로그를 완성합니다.
const options = { provider: 'openai', key: 'mock-only', question: '종이 크기 설정', device: 'Windows' }; // 과금이 불가능한 가짜 인증값입니다.
const mock = (send, config = {}) => createChat(catalog, { manualPath: '', vllmURL: '', ...config, send }); // 실제 실행 환경과 외부 통신을 분리합니다.
const json = data => new Response(JSON.stringify(data)); // 정상 HTTP 응답을 흉내 냅니다.
const output = (pages, answer = '용지 크기를 확인하세요.', status = 'completed') => json({ // Responses의 원시 응답과 같은 모양을 만듭니다.
  status, output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ answer, pages }) }] }], // 모델의 구조화된 출력을 넣습니다.
}); // 모의 응답 준비를 마칩니다.

test('연결 확인은 목록만 조회하고 생성 요청은 따로 보낸다', async () => { // 사용자의 질문 전 과금 요청이 없는지 확인합니다.
  const calls = []; // 요청 순서를 기록합니다.
  const chat = mock(async (url, init) => { // 실제 네트워크를 대신합니다.
    calls.push({ url, init }); // 인증과 경로 확인용 모의 요청입니다.
    return init.method === 'GET' ? json({ data: [{ id: 'gpt-6.1-sol' }] }) : output([42, 42]); // 호출 성격에 맞는 결과를 돌려줍니다.
  }); // 모의 클라이언트를 준비했습니다.
  assert.equal(calls.length, 0); // 앱을 준비할 때는 호출하지 않습니다.
  assert.deepEqual(await chat.check(options), { model: 'gpt-6.1-sol' }); // 기본 모델을 확인합니다.
  assert.equal(calls.length, 1); // 연결 확인은 한 번의 요청입니다.
  assert.equal(calls[0].url, 'https://api.openai.com/v1/models'); // 조회 경로를 고정합니다.
  assert.equal(calls[0].init.method, 'GET'); // 생성 API 호출을 금지합니다.
  assert.equal(calls[0].init.body, undefined); // 조회 시에는 질문도 보내지 않습니다.
  await assert.rejects(chat.check({ ...options, model: 'not-listed' }), { status: 400 }); // 모델 접근을 임의로 가정하지 않습니다.
  const history = [{ role: 'user', content: '용지 크기 설정' }, { role: 'assistant', content: '확인하셨나요?' }]; // 후속 질문의 문맥입니다.
  const result = await chat.ask({ ...options, history, model: 'selected', question: '그래도 안 돼요.' }); // 짧은 후속 발화에서 이전 문의를 다시 찾습니다.
  assert.deepEqual(result, { answer: '용지 크기를 확인하세요.', pages: [42] }); // 중복 인용은 합칩니다.
  const { url, init } = calls[2]; // 생성 요청을 조사합니다.
  assert.equal(url, 'https://api.openai.com/v1/responses'); // Responses 경로를 확인합니다.
  assert.equal(init.headers.Authorization, 'Bearer ' + options.key); // 인증은 헤더에 둡니다.
  assert.equal(init.redirect, 'error'); // 임의의 리디렉션을 따르지 않습니다.
  assert.equal(init.body.includes(options.key), false); // 인증 입력을 질문과 구분합니다.
  const body = JSON.parse(init.body); // 전송 JSON을 읽습니다.
  assert.equal(body.model, 'selected'); // 사용자가 지정한 모델을 유지합니다.
  assert.equal(body.store, false); // 응답 저장을 요청하지 않습니다.
  assert.equal(body.text.format.type, 'json_schema'); // 쪽수가 있는 답변 구조를 요청합니다.
  const input = JSON.parse(body.input); // 대화와 근거의 전달 범위를 확인합니다.
  assert.deepEqual(input.history, history); // 이전 대화를 유지합니다.
  assert.equal(input.device, 'Windows'); // 기기 정보가 전달됩니다.
  assert.deepEqual(input.sources.map(s => s.pages), [[42]]); // 다른 문서의 쪽수는 제외합니다.
}); // 기본 작동 검증을 마칩니다.

test('근거 없는 질문과 위치만 있는 문의는 모델을 호출하지 않는다', async () => { // 검색에서 근거가 없으면 기기 정보만으로 생성하지 않습니다.
  let count = 0; // 요청 수를 셉니다.
  const chat = mock(async () => { count++; return output([42]); }); // 잘못 호출하면 수에 반영됩니다.
  assert.deepEqual((await chat.ask({ ...options, question: '오늘 꽃구경하고 싶어요' })).pages, []); // 범위 밖 질문은 보류합니다.
  assert.deepEqual((await chat.ask({ ...options, question: '팩스 송신' })).pages, [45]); // 위치만 로컬에서 전달합니다.
  assert.equal(count, 0); // 두 경우 모두 외부 호출이 없습니다.
}); // 보류 검증을 마칩니다.

test('선택한 기종과 다른 전용 안내를 모델에 전달하지 않는다', async () => { // 같은 제목의 자료에서 지원 모델을 확인합니다.
  const cases = ['L6460', 'L6490'].map((product, i) => ({ // 기종에 따라 서로 다른 근거를 둡니다.
    when: { product_model: product + ' Series' }, answer: { text: product + ' 안내', source_pages: [10 + i] }, // 모델 조건과 쪽 번호를 함께 지정합니다.
  })); // 가상 조건별 상담 자료를 마칩니다.
  let received; // 서버에 전달된 자료를 확인합니다.
  const send = async (url, init) => { received = JSON.parse(JSON.parse(init.body).input); return output([11], 'L6490 안내'); }; // 모의 응답을 돌려줍니다.
  const chat = createChat({ scenarios: [{ title: '팩스 송신', cases }] }, { manualPath: '', send }); // 기종별 검색을 시험합니다.
  await chat.ask({ ...options, device: 'L6490 Series', question: '팩스 보내려면?' }); // L6490 모드로 전송 방법을 묻습니다.
  assert.deepEqual(received.sources.map(s => s.pages), [[11]]); // 다른 기종 전용 근거를 배제합니다.
}); // 기종 조건을 확인했습니다.

test('근거에 없는 인용과 미완성 응답은 표시하지 않는다', async () => { // 불확실한 응답의 노출을 막습니다.
  for (const reply of [output([45]), output([]), output([42], '다른 44쪽을 보세요.'), output([42], '중단', 'incomplete'), json({})]) { // 인용 오류와 응답 중단을 재현합니다.
    const result = await mock(async () => reply).ask(options); // 모의 생성 결과를 검사합니다.
    assert.deepEqual(result.pages, []); // 근거 표시를 비웁니다.
    assert.match(result.answer, /근거/); // 고객에게 보류 사유를 알려 줍니다.
  } // 다음 실패 유형을 확인합니다.
}); // 인용 검증을 마칩니다.

test('vLLM은 실행자가 정한 서버만 사용한다', async () => { // 사용자 입력으로 전송 목적지를 바꾸지 못하게 합니다.
  const calls = []; // 호출 대상과 요청 형식을 기록합니다.
  const send = async (url, init) => { // vLLM 호환 서버를 대신합니다.
    calls.push({ url, init }); // 실제 요청을 보내지 않습니다.
    if (init.method === 'GET') return json({ data: [{ id: 'my-local-model' }] }); // 서버의 첫 번째 모델입니다.
    const content = JSON.stringify({ answer: '확인하세요.', pages: [42] }); // 응답 안에 구조화된 문자열을 담습니다.
    return json({ choices: [{ finish_reason: 'stop', message: { content } }] }); // Chat Completions 형식으로 돌려줍니다.
  }; // 모의 전송을 마칩니다.
  const local = { ...options, provider: 'vllm', key: '', model: '', base: 'https://example.invalid' }; // 사용자 입력의 주소를 무시해야 합니다.
  await assert.rejects(mock(send, { vllmURL: 'http://example.invalid/v1' }).check(local), { status: 503 }); // 원격 평문 주소는 거부합니다.
  const chat = mock(send, { vllmURL: 'http://127.0.0.1:8000/v1/' }); // 루프백 주소를 사용합니다.
  assert.deepEqual(await chat.ask(local), { answer: '확인하세요.', pages: [42] }); // vLLM의 응답을 처리합니다.
  assert.deepEqual(calls.map(c => c.url), ['http://127.0.0.1:8000/v1/models', 'http://127.0.0.1:8000/v1/chat/completions']); // 주소가 고정되고 경로가 중복되지 않습니다.
  assert.equal(calls[1].init.headers.Authorization, undefined); // 키가 없으면 임의의 인증값을 넣지 않습니다.
  const body = JSON.parse(calls[1].init.body); // 호환 요청을 검사합니다.
  assert.equal(body.model, 'my-local-model'); // 서버가 제시한 모델을 사용합니다.
  assert.equal(body.response_format.type, 'json_schema'); // 출처를 검증할 구조로 요청합니다.
}); // 호환 서버 검증을 마칩니다.

test('잘못된 키, 호출 제한, 네트워크 예외에서 민감한 내용을 노출하지 않는다', async () => { // 오류 처리 검증입니다.
  for (const [status, expected] of [[401, 403], [429, 429], [0, 502]]) { // 각 실패에 대응하는 앱 상태 코드입니다.
    const chat = mock(async () => { // 키가 들어간 외부 오류를 재현합니다.
      if (!status) throw new Error(options.key); // 통신 오류를 냅니다.
      return new Response(options.key, { status }); // 가짜 키를 응답 본문에 담습니다.
    }); // 서버 오류를 준비했습니다.
    await assert.rejects(chat.check(options), err => err.status === expected && !err.message.includes(options.key)); // 고객용 메시지에는 키가 없습니다.
  } // 다음 실패를 확인합니다.
}); // 오류 검증을 마칩니다.

test('직접 넣은 쪽별 문서는 로컬에서 검색하고 잘못된 쪽수는 거부한다', async t => { // 설명서 보강을 확인합니다.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mfp-mock-')); // 이 시험만의 빈 폴더를 만듭니다.
  const file = path.join(dir, 'mock.v1.json'); // 합성한 문서 파일입니다.
  fs.writeFileSync(file, JSON.stringify({ 18: '인쇄 품질 설정' }), 'utf8'); // 시험용 자료만 저장합니다.
  t.after(() => { fs.unlinkSync(file); fs.rmdirSync(dir); }); // 시험이 끝나면 이번에 만든 파일과 빈 폴더만 지웁니다.
  const chat = mock(async () => output([18], '설정을 확인하세요.'), { manualPath: file }); // 사용자 문서를 읽는 경로를 시험합니다.
  assert.deepEqual((await chat.ask({ ...options, question: '인쇄 품질' })).pages, [18]); // 답변에 문서의 쪽수를 사용합니다.
  fs.writeFileSync(file, JSON.stringify({ 300: '범위를 벗어난 쪽수' }), 'utf8'); // 잘못된 형식을 만듭니다.
  assert.throws(() => mock(async () => json({}), { manualPath: file }), { status: 500 }); // 파일 오류를 사용자가 확인할 수 있습니다.
}); // 쪽별 보강 검증을 마칩니다.
