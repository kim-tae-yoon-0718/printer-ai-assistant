// #@title 복합기 케어 로컬 앱 통합 시험
// #@markdown 임시 로컬 포트와 모의 모델을 사용해 선택 상담, 연결 만료와 이력 분리를 확인합니다.
'use strict'; // 선언하지 않은 변수를 허용하지 않습니다.
const { test } = require('node:test'); // Node에 포함된 시험 도구입니다.
const assert = require('node:assert/strict'); // 기대한 화면과 실제 응답을 비교합니다.
const { once } = require('node:events'); // 준비된 서버만 호출합니다.
const { createApp } = require('../server.cjs'); // 공개 앱과 같은 요청 처리기를 씁니다.
async function fixture(t) { // 비용 없이 연결과 종료를 반복할 수 있습니다.
  const calls = []; // 모의 요청의 기기와 이력 길이를 확인합니다.
  const chat = { // 네트워크 대신 응답을 고정합니다.
    check:async () => ({model:'demo'}), // 모델 이름만 반환합니다.
    ask:async ({history,device}) => { calls.push([device,history.length]); return {answer:'안내',pages:[105]}; } // 키나 질문은 기록하지 않습니다.
  }; // 모의 모델 정의가 끝났습니다.
  let clock = 0; // 대기 없이 만료를 시험합니다.
  const server = createApp({chat,now:() => clock}); // 테스트 전용 설정을 넣습니다.
  server.listen(0,'127.0.0.1'); // 다른 앱과 겹치지 않는 포트를 선택합니다.
  await once(server,'listening'); // 요청을 받을 수 있을 때까지 기다립니다.
  t.after(() => server.close()); // 시험 후 포트를 반납합니다.
  const url = 'http://127.0.0.1:'+server.address().port; // 테스트 PC만 접근합니다.
  async function post(endpoint,body,session = '',extra = {}) { // 브라우저와 같은 요청을 만듭니다.
    const headers = {'content-type':'application/json','x-session':session,origin:url,...extra}; // 출처와 탭 연결을 지정합니다.
    const res = await fetch(url+'/api/'+endpoint,{method:'POST',headers,body:JSON.stringify(body)}); // 실제 HTTP 요청을 보냅니다.
    return {status:res.status,data:await res.json()}; // 응답 코드와 화면 내용을 돌려줍니다.
  } // 요청 도우미 끝입니다.
  return {url,post,calls,expire:() => { clock += 30*60*1000; }}; // 30분을 즉시 건너뛸 수 있습니다.
} // 시험 준비 끝입니다.
test('오프라인 선택 상담 · 브라우저 자산과 검색, 노즐 검사 안내에서 다음 결과 선택까지',async t => { // 시작부터 후속 선택까지 검증합니다.
  const {url,post,calls} = await fixture(t); // 외부 모델이 없는 서버를 엽니다.
  for (const p of ['/','/app.js','/style.css']) assert.equal((await fetch(url+p)).status,200); // 화면 구성이 빠지지 않아야 합니다.
  const {directory} = await (await fetch(url+'/api/start')).json(); // 실제 검색 경로를 받습니다.
  assert.equal(directory.length,333); // 공개판의 문의 수입니다.
  const ids = ['PRODUCT:L6490 Series',...directory.find(x => x.label.includes('노즐 검사와 패턴')).ids]; // 해당 장치의 문의를 고릅니다.
  const first = await post('choice',{ids}); // 최초 질문을 조회합니다.
  ids.push(first.data.options.find(o => o.label.startsWith('아직 패턴')).id); // 출력 전 상태를 선택합니다.
  const answer = await post('choice',{ids}); // 첫 안내를 조회합니다.
  assert.equal(answer.data.type,'summary'); // 설명서 링크 외에 요약도 있어야 합니다.
  assert.deepEqual(answer.data.pages,[105,106]); // 원본 쪽수와 연결합니다.
  const next = await post('choice',{ids:[...ids,'FOLLOWUP']}); // 실제 후속 화면을 불러옵니다.
  assert.match(next.data.options[0].label,/인쇄한 뒤/); // 고객의 다음 관찰을 기다립니다.
  assert.equal(calls.length,0); // 선택 상담에서는 모델이 호출되지 않습니다.
}); // 오프라인 시험 끝입니다.
test('다른 출처와 잘못된 선택을 거부하고 내부 파일을 제공하지 않음',async t => { // 입력과 정적 파일 범위를 검증합니다.
  const {url,post} = await fixture(t); // 전용 서버를 엽니다.
  assert.equal((await post('choice',{ids:['RESOLVED']})).status,400); // 선택을 건너뛰지 못하게 합니다.
  assert.equal((await post('choice',{},'',{origin:'https://example.org'})).status,403); // 외부 페이지 요청을 거절합니다.
  assert.equal((await post('connect',{},'',{'content-type':'text/plain'})).status,415); // JSON 외의 형식을 거절합니다.
  for (const p of ['/server.cjs','/local/manual.json','/.env']) assert.equal((await fetch(url+p)).status,404); // 내부 파일이 공개되지 않습니다.
}); // 요청 범위 시험 끝입니다.
test('탭과 기기별 대화 분리, 3쌍 제한, 명시적 연결 해제와 30분 만료',async t => { // 키 수명과 이력의 범위를 검증합니다.
  const {post,calls,expire} = await fixture(t); // 가상 시계를 사용합니다.
  const open = async () => (await post('connect',{provider:'openai',key:'fixture-only'})).data; // 모의 키만 전달합니다.
  const a = await open(), b = await open(); // 두 탭을 엽니다.
  assert.deepEqual(Object.keys(a).sort(),['model','token']); // 키를 반환하지 않습니다.
  assert.notEqual(a.token,b.token); // 탭마다 연결을 구분합니다.
  const ask = (session,device = 'L6490 Series') => post('ask',{device,question:'노즐 검사'},session.token); // 모의 모델에만 요청합니다.
  for (let i=0;i<5;i++) assert.equal((await ask(a)).status,200); // 최근 세 쌍보다 긴 대화를 만듭니다.
  await ask(b); // 다른 탭의 첫 질문입니다.
  await ask(a,'L6460 Series'); // 첫 탭에서 기기를 변경합니다.
  assert.deepEqual(calls.map(x => x[1]),[0,2,4,6,6,0,0]); // 탭과 기기가 달라지면 이력이 비워져야 합니다.
  await post('disconnect',{},a.token); // 직접 해제합니다.
  assert.equal((await ask(a)).status,401); // 해제한 번호는 재사용할 수 없습니다.
  expire(); // 30분간 사용하지 않은 상황입니다.
  assert.equal((await ask(b)).status,401); // 만료된 연결을 거절합니다.
}); // 세션 시험 끝입니다.
