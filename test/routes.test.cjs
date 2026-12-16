// #@title 두 기종의 전체 문의와 1,365개 선택 경로 검사
// #@markdown 공개 화면의 선택지만 눌러 지정된 안내나 상담사 확인으로 이어지는지 검사합니다. 답변 내용의 정확도는 채점하지 않습니다.
'use strict'; // 잘못된 변수 사용을 오류로 처리합니다.
const test = require('node:test'); // 별도 설치 없이 Node의 테스트 실행기를 사용합니다.
const assert = require('node:assert/strict'); // 조건값의 자료형과 화면 종류를 엄격하게 비교합니다.
const { catalog } = require('../src/catalog.cjs'); // 공개판의 문의, 상황, 적용 조건을 읽습니다.
const { directory, present } = require('../src/choice.cjs'); // 실제 앱의 검색 목록과 선택 화면을 사용합니다.
const { SourceChoiceService } = require('../src/engine_v17.cjs'); // 선택 결과가 어느 상황에 연결됐는지 확인합니다.
const routes = new Map(directory().map(({ ids }) => [ids.at(-1), ids])); // 문의별 분야와 페이지 이동 경로를 모읍니다.
const products = ['L6490 Series', 'L6460 Series']; // 지원하는 두 기종을 각각 검사합니다.
for (const product of products) { // 기종에 따라 열리지 않는 문의를 구분합니다.
  test(product + '에서 전체 333개 문의를 열 수 있다', () => { // 제품 선택부터 문의 진입까지 확인합니다.
    assert.equal(routes.size, 333); // 목록에서 사라지거나 중복된 문의가 없는지 확인합니다.
    for (const topic of catalog.scenarios) { // 등록된 각 문의를 한 번씩 방문합니다.
      const route = routes.get('SCENARIO:' + topic.id); // 실제 검색 결과에서 해당 문의 경로를 가져옵니다.
      assert.ok(route, topic.id); // 누락된 문의 번호를 실패 메시지에 남깁니다.
      const view = present(['PRODUCT:' + product, ...route]); // 기종 선택부터 페이지 이동을 거쳐 문의를 엽니다.
      assert.ok(['question', 'answer', 'consult'].includes(view.kind), topic.id); // 질문이나 답변, 상담사 확인으로 진입했는지 검사합니다.
    } // 전체 문의 방문을 마칩니다.
  }); // 기종별 검사 결과를 기록합니다.
} // 두 기종의 검사를 마칩니다.
function visit(topic, item) { // 다른 상황의 선택 이력이 섞이지 않도록 매번 새 상담을 엽니다.
  const service = new SourceChoiceService(catalog); // 선택 상담 엔진만 사용하며 API를 호출하지 않습니다.
  const product = item.when.product_model ?? topic.entry_facts?.product_model ?? products[0]; // 기종 제한이 없으면 첫 기종으로 검사합니다.
  const route = routes.get('SCENARIO:' + topic.id); // 사용자가 고를 수 있는 실제 경로를 읽습니다.
  let view = service.getScreen(); // 제품 선택 화면에서 시작합니다.
  function choose(id) { // 현재 화면에 나온 버튼만 누릅니다.
    assert.ok(view.options.some(option => option.id === id), item.id + ' · ' + id); // 화면에 없는 선택값 주입을 막습니다.
    view = service.choose(id, view.id); // 선택한 뒤 새 화면을 받습니다.
  } // 한 단계 이동을 마칩니다.
  for (const id of ['PRODUCT:' + product, ...route]) choose(id); // 제품과 분야, 페이지, 문의를 차례로 선택합니다.
  const visited = new Set(); // 같은 질문을 끝없이 되묻는 경우를 검사합니다.
  while (view.kind === 'question') { // 지금 화면에 표시된 질문에만 답합니다.
    const field = topic.fields.find(candidate => candidate.id === view.field); // 화면의 질문 번호로 선택지 정의를 찾습니다.
    assert.ok(field && !visited.has(field.id), item.id + ' · ' + view.title); // 알 수 없는 질문과 반복 질문을 검출합니다.
    visited.add(field.id); // 이 질문에 답했다는 기록을 남깁니다.
    assert.ok(Object.hasOwn(item.when, field.id), item.id + ' · ' + field.id); // 이 상황에서 확인하지 않은 값을 추측하지 않습니다.
    const index = field.options.findIndex(option => option.value === item.when[field.id]); // 해당 조건과 일치하는 선택지의 순번을 찾습니다.
    assert.notEqual(index, -1, item.id + ' · ' + field.id); // 조건에 대응하는 버튼이 없으면 중단합니다.
    choose('VALUE:' + field.id + ':' + index); // 실제 화면의 선택 번호로 상담을 진행합니다.
  } // 필요한 질문에 모두 답했습니다.
  return view; // 마지막 화면을 검사 함수에 전달합니다.
} // 한 상황의 경로 재현을 마칩니다.
test('1,365개 상황이 지정된 답변이나 상담사 확인 사유로 연결된다', () => { // 상황별로 안내 대상을 검증합니다.
  let count = 0; // 확인을 마친 상황의 수를 기록합니다.
  for (const topic of catalog.scenarios) { // 모든 분야의 문의를 순회합니다.
    for (const item of topic.cases) { // 각 문의에 등록된 조건 조합을 하나씩 선택합니다.
      const view = visit(topic, item); // 공개 화면에서 선택 경로를 재현합니다.
      if (item.disposition === 'answer') { // 직접 안내와 설명서 참조를 확인합니다.
        assert.equal(view.kind, 'answer', item.id); // 답변 화면이 나타나야 합니다.
        assert.equal(view.answer.case_id, item.id, topic.id); // 비슷한 다른 상황의 답변으로 잘못 연결되지 않았는지 봅니다.
        assert.equal(view.answer.kind, item.answer.kind, item.id); // 안내 유형도 원래 지정한 값과 일치해야 합니다.
      } else { // 상담사 검토가 필요하다고 등록된 경우입니다.
        assert.equal(view.kind, 'consult', item.id); // 임의의 기술 안내를 내보내지 않아야 합니다.
        assert.equal(view.reason, item.disposition, item.id); // 지정한 확인 사유와 실제 사유를 대조합니다.
      } // 해당 상황의 결과 검사를 마칩니다.
      assert.deepEqual(view.answer.source_pages, item.answer.source_pages, item.id); // 화면의 근거 쪽수도 확인합니다.
      count += 1; // 성공적으로 확인한 상황 하나를 더합니다.
    } // 이 문의에 등록된 모든 상황을 확인했습니다.
  } // 전체 문의 순회를 마칩니다.
  assert.equal(count, 1365); // 검사한 상황이 누락되지 않았는지 확인합니다.
}); // 전체 경로 검사를 마칩니다.
