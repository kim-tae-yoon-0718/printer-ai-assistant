// #@title 공개 상담 목록의 분기와 안내 범위 확인
// #@markdown 인터넷이나 모델 없이 자료 연결과 실제 선택 화면을 검사합니다.
'use strict'; // 테스트에서 잘못 선언한 값을 바로 찾습니다.
const test = require('node:test'); // Node 내장 테스트 실행기를 사용합니다.
const assert = require('node:assert/strict'); // 숫자와 문자열을 엄격하게 구분합니다.
const { catalog } = require('../src/catalog.cjs'); // 배포본의 상담 목록만 읽습니다.
const { directory, present } = require('../src/choice.cjs'); // 실제 화면의 검색 및 상담 함수를 사용합니다.
const items = catalog.scenarios.flatMap(scenario => scenario.cases); // 전체 문의의 상황별 안내를 모읍니다.
test('분야와 문의, 상황, 후속 경로의 연결을 유지한다', () => { // 원 프로젝트의 목록 규모와 연결을 확인합니다.
  const ids = new Set(catalog.scenarios.map(scenario => scenario.id)); // 중복된 문의 번호를 걸러냅니다.
  assert.equal(catalog.categories.length, 17); // 분야 수를 확인합니다.
  assert.equal(catalog.scenarios.length, 333); // 전체 문의 수를 확인합니다.
  assert.equal(ids.size, 333); // 모든 문의 번호가 고유한지 확인합니다.
  assert.equal(items.length, 1365); // 각 조건에 대응하는 전체 상황 수를 확인합니다.
  assert.equal(new Set(items.map(item => item.id)).size, 1365); // 중복된 상황 번호가 없는지 확인합니다.
  const edges = items.flatMap(item => item.next); // 다음 단계 선택지를 모읍니다.
  assert.equal(edges.length, 1101); // 후속 안내 연결 수를 검증합니다.
  for (const edge of edges) { // 한 가지 또는 여러 가지 문의로 이어지는 선택지를 검사합니다.
    const targets = edge.target_scenario_ids ?? [edge.target_scenario_id]; // 두 가지 연결 형식을 동일하게 처리합니다.
    assert.ok(targets.length && targets.every(id => ids.has(id)), edge.label); // 연결 대상이 실제로 있는지 확인합니다.
  } // 모든 후속 연결 검사를 마칩니다.
}); // 목록 검사를 마칩니다.
test('답변 종류와 출처를 구분하고 원문 삽화를 포함하지 않는다', () => { // 요약과 쪽수 안내를 혼동하지 않게 합니다.
  for (const { answer, disposition } of items) { // 각 상황의 최종 표시 정보를 확인합니다.
    assert.ok(answer.text.trim()); // 공백뿐인 답변을 허용하지 않습니다.
    assert.equal(answer.kind === 'handoff', disposition !== 'answer'); // 상담사 확인이 필요한 건을 직접 안내로 바꾸지 않습니다.
    if (answer.kind === 'reference') assert.match(answer.text, /설명서 위치/); // 쪽수만 안내하는 경우를 명시합니다.
    assert.deepEqual(answer.visual_pages, []); // 원본 그림을 불러오지 않는지 확인합니다.
    assert.ok(answer.source_pages.length > 0); // 설명서 출처가 비어 있지 않아야 합니다.
    assert.ok(answer.source_pages.every(page => Number.isInteger(page) && page >= 1 && page <= catalog.source.pages)); // 쪽수 범위를 확인합니다.
  } // 전체 공개 안내 검사를 마칩니다.
}); // 출처 검사를 마칩니다.
test('제품 선택부터 용지 설정과 후속 질문까지 이어진다', () => { // 사용자 화면에 나타나는 선택만 사용합니다.
  const ids = ['PRODUCT:L6490 Series', 'CATEGORY:paper', 'SCENARIO:A-S0026', 'VALUE:paper_setting_state:2']; // 급지 후 설정 창이 뜨지 않는 상황을 선택합니다.
  const first = present(ids); // 앱에서 사용하는 안내를 받습니다.
  assert.equal(first.type, 'summary'); // 직접 안내를 제공하는지 확인합니다.
  assert.match(first.text, /자동 표시/); // 실제 증상과 맞는 설정을 안내합니다.
  assert.ok(first.pages.includes(26)); // 관련 쪽수를 함께 표시합니다.
  const next = present([...ids, 'FOLLOWUP', 'FOLLOWUP:0']); // 관련 설정 문의로 한 번 더 이동합니다.
  assert.equal(next.kind, 'question'); // 앞선 조건을 재사용하며 필요한 다음 질문을 표시합니다.
}); // 후속 연결 검사를 마칩니다.
test('모델 제한, 설명서 참조, 상담사 확인을 분리한다', () => { // 사용자가 볼 수 있는 세 가지 결과를 검사합니다.
  const entries = directory(); // 실제 검색 목록을 읽습니다.
  const route = id => entries.find(entry => entry.ids.includes('SCENARIO:' + id)).ids; // 화면에 표시되는 경로로 접근합니다.
  const unsupported = present(['PRODUCT:L6460 Series', ...route('A-S0106')]); // 지원하지 않는 모델의 팩스 문의를 엽니다.
  assert.match(unsupported.text, /팩스를 지원하지 않습니다/); // 모델별 지원 범위를 안내합니다.
  assert.equal(present(['PRODUCT:L6490 Series', ...route('A-S0005')]).type, 'reference'); // 고지 사항은 설명서 쪽수로 안내합니다.
  assert.equal(present(['PRODUCT:L6490 Series', ...route('A-S0074')]).kind, 'consult'); // 명확하지 않은 카드 복사 절차는 상담 확인으로 넘깁니다.
}); // 실제 표시 결과 검사를 마칩니다.
