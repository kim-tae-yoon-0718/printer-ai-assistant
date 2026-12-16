// #@title 복합기 선택 상담의 공개 자료 불러오기
// #@markdown 사용자가 고른 조건에 맞춰 요약 안내, 설명서 참조, 상담사 확인을 구분합니다.
'use strict'; // 잘못된 변수 사용을 오류로 처리합니다.
const categories = require('../data/categories.v1.json'); // 화면에 표시할 문의 분야를 순서대로 읽습니다.
const summaries = require('../data/summaries.v1.json'); // 공개판을 위해 별도로 작성한 짧은 설명만 읽습니다.
function describe(scenario, item) { // 내부 조건값 대신 실제 선택지 문구를 조합합니다.
  const labels = scenario.fields.flatMap(field => { // 문의별 질문 순서를 따릅니다.
    if (!Object.hasOwn(item.when, field.id)) return []; // 해당 상황에 사용하지 않는 조건을 건너뜁니다.
    const selected = field.options.find(option => option.value === item.when[field.id]); // 선택값의 자료형까지 비교합니다.
    return selected ? [selected.label] : []; // 내부 코드가 그대로 노출되지 않게 합니다.
  }); // 선택한 항목의 목록을 완성합니다.
  return labels.join(' · ') || scenario.title; // 조건 없이 고른 문의는 제목으로 설명합니다.
} // 상황 설명을 마칩니다.
function expand(scenario, item) { // 한 상황을 선택 상담 엔진의 입력 형식으로 바꿉니다.
  const { pages, summary, ...branch } = item; // 데이터 파일의 간결한 저장 형식을 풉니다.
  const disposition = item.disposition ?? 'answer'; // 원래 상담사 확인이 필요한 경우를 유지합니다.
  const situation = describe(scenario, item); // 화면에서 선택한 조건의 이름을 모읍니다.
  const message = summaries[summary ?? item.id]; // 공통 답변은 별칭으로, 개별 답변은 상황 번호로 찾습니다.
  const kind = disposition !== 'answer' ? 'handoff' : message ? 'summary' : 'reference'; // 설명서 위치와 직접 안내를 구별합니다.
  const location = pages.join(', ') + '쪽'; // 사용자가 설명서에서 찾아볼 쪽수를 표시합니다.
  let text = message; // 해당 상황의 요약이 있으면 사용합니다.
  if (kind === 'reference') text = `이 항목은 설명서 위치를 안내합니다. 사용설명서 ${location}에서 ‘${scenario.title}’에 해당하는 내용을 확인해 주세요.`; // 요약하지 않은 조작은 추측하지 않습니다.
  if (kind === 'handoff') text = `선택한 조건에서는 조치 방법을 확정하기 어렵습니다. 사용설명서 ${location}을 참고해 고객 지원에 확인해 주세요.`; // 검토가 필요한 상황에는 실행을 권하지 않습니다.
  const answer = { kind, text, source_pages: pages, visual_pages: [] }; // 페이지 번호만 제공하고 설명서 삽화는 넣지 않습니다.
  return { ...branch, disposition, situation, answer, next: item.next ?? [] }; // 후속 선택지가 없는 경우 빈 목록을 제공합니다.
} // 상황 변환을 마칩니다.
const scenarios = categories.flatMap(({ id }) => { // 공개한 분야별 데이터만 합칩니다.
  const topics = require(`../data/${id}.v1.json`); // 분야에 해당하는 문의 목록을 읽습니다.
  return topics.map(topic => ({ ...topic, answer_title: topic.title, cases: topic.cases.map(item => expand(topic, item)) })); // 제목과 조건별 안내를 연결합니다.
}); // 모든 문의를 선택 엔진에 전달할 준비를 마칩니다.
const source = { path: 'NPD6592-03', pages: 282 }; // 로컬 파일 경로 대신 설명서 판 번호를 표시합니다.
const catalog = { artifact_version: 'v1', source, categories, scenarios }; // 공개판의 버전과 사용 자료를 묶습니다.
module.exports = { catalog }; // 선택 상담과 자유 대화에서 같은 목록을 사용합니다.
