// #@title 복합기 선택 상담과 문의 검색
// #@markdown 고객이 거친 선택만 순서대로 적용하고 현재 화면과 해당 설명서 쪽수를 반환합니다.
'use strict'; // 오타로 전역 변수를 만들지 않습니다.
const { catalog } = require('./catalog.cjs'); // 공개용 조건과 안내를 읽습니다.
const { SourceChoiceService } = require('./engine_v17.cjs'); // 원 프로젝트의 선택·조건 재사용 엔진입니다.
const display = require('./display_v1.cjs'); // 화면용 안내 문장을 정리합니다.
const invalid = () => Object.assign(new Error('선택 경로를 확인하고 처음부터 다시 시작해 주세요.'), {status:400}); // 임의 입력은 그대로 돌려주지 않습니다.
function present(ids = []) { // 예시 경로는 ['PRODUCT:L6490 Series','CATEGORY:scan']입니다.
  if (!Array.isArray(ids) || ids.length > 96) throw invalid(); // 한 번에 처리하는 선택 수를 제한합니다.
  const service = new SourceChoiceService(catalog); // 요청 사이에 고객의 장치 정보를 저장하지 않습니다.
  let view = service.getScreen(); // 제품 선택 화면에서 출발합니다.
  const trail = []; // 되돌아갈 때 사용할 화면 이름을 보관합니다.
  for (const id of ids) { // 고객이 실제 누른 순서대로 살펴봅니다.
    const option = view.options.find(item => item.id === id); // 지금 화면에 제공된 선택인지 확인합니다.
    if (!option) throw invalid(); // 다른 화면의 선택이 들어오면 중단합니다.
    trail.push(option.label); // 내부 값 대신 화면에 표시된 문구만 기록합니다.
    view = service.choose(id, view.id); // 선택이 적용된 새 화면을 받습니다.
  } // 고객의 현재 화면에 도달했습니다.
  const { title, kind, options, answer, page, total } = view; // 화면에 필요한 필드만 꺼냅니다.
  const pages = [...new Set(answer?.source_pages || [])].filter(n => Number.isInteger(n) && n > 0 && n <= 282); // 해당 판의 실제 쪽수만 표시합니다.
  const text = kind === 'consult_done' ? '상담사 연결 의사를 확인하는 예시입니다. 실제 연결이나 접수, 기록 저장은 이루어지지 않습니다.' : display.clean(answer?.text || ''); // 외부 전송이 없는 공개판의 동작을 설명합니다.
  return { title, kind, trail, page, total, options:options.map(({id,label}) => ({id,label})), text, pages, type:answer?.kind }; // 고객용 화면과 출처만 반환합니다.
} // 선택 처리 끝입니다.
function directory() { // 검색 결과를 눌러도 현재 화면의 선택 규칙을 따르도록 경로를 만듭니다.
  const index = new Map(); // 여러 분야에 있는 같은 문의는 한 번만 표시합니다.
  for (const category of catalog.categories) { // 분야별 목록을 순회합니다.
    const path = ['CATEGORY:' + category.id]; // 제품은 클릭 시점에 지정합니다.
    while (true) { // 각 문의가 있는 실제 페이지까지 이동합니다.
      const screen = present(['PRODUCT:L6490 Series', ...path]); // 두 제품이 공유하는 목록을 원 엔진에서 조회합니다.
      for (const item of screen.options) { // 문의와 화면 전환 버튼을 구분합니다.
        if (item.id.startsWith('SCENARIO:') && !index.has(item.id)) index.set(item.id, {label:item.label, category:category.label, ids:[...path,item.id]}); // 클릭할 선택만 담습니다.
      } // 한 화면을 모두 읽었습니다.
      if (!screen.options.some(item => item.id === 'NEXT_PAGE')) break; // 마지막 페이지에서 멈춥니다.
      path.push('NEXT_PAGE'); // 다음 페이지 항목도 검색할 수 있게 합니다.
    } // 해당 분야를 마칩니다.
  } // 전체 분야를 확인했습니다.
  return [...index.values()]; // 완성한 문의 목록을 반환합니다.
} // 검색 경로 생성 끝입니다.
module.exports = { present, directory }; // 앱과 테스트가 같은 경로를 사용합니다.
