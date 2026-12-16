// #@title 자동 연결 표시와 키보드 전송을 제공하는 상담 화면 v4
// #@markdown 기본 모드는 저장된 안내를 제공하고, 완전 구현 모드는 연결된 모델에 직접 질문도 보낼 수 있어요.
'use strict'; // 화면 상호작용의 전역 변수 오염을 막아요.
const $ = (selector) => document.querySelector(selector); // 한 번에 필요한 화면 요소를 찾아요.
const modeButtons = [...document.querySelectorAll('[data-mode]')]; // 두 상담 방식을 전환하는 버튼이에요.
const setup = $('#setup'); // 네 환경 그룹과 모델을 선택하는 양식이에요.
const composer = $('#composer'); // 버튼 클릭과 Enter가 같은 전송 동작을 사용해요.
const modelNames = { sol: 'GPT-6.1 Sol', qwen: 'Qwen3.8 27B' }; // 고객에게 표시할 모델 이름이에요.
const basicReasons = { // 기본 모드에서 각 모델을 사용할 수 없는 이유를 표시해요.
  sol: 'OpenAI API 키와 매뉴얼 검색 서버가 필요해요.', // Sol에 필요한 외부 API와 검색 환경을 알려요.
  qwen: '매뉴얼 검색 서버와 27B용 GPU 서버가 필요해요.', // 자체 호스팅에 필요한 두 서버를 알려요.
}; // 서버에 연결하지 않아도 볼 수 있는 안내예요.
const statusReasons = { // 확인된 이유 코드만 화면에 짧게 표시해요.
  shared_search_stopped: '공용 매뉴얼 검색 서버가 꺼져 있어요.', // Sol도 매뉴얼 검색을 거쳐 답변해요.
  qwen_stopped: '27B의 GCP GPU가 종료됐어요.', // GPU가 꺼진 상태를 보여줘요.
  qwen_disabled: '27B 답변 모델을 중지했어요.', // 검색이 살아 있어도 27B는 별도로 중지할 수 있어요.
  search_unavailable: '매뉴얼 검색에 연결할 수 없어요.', // 생성 모델이 준비돼도 검색이 필요해요.
  sol_not_configured: 'Sol을 사용하려면 API 키 설정이 필요해요.', // 값을 요청 화면에 표시하지 않아요.
  sol_budget: 'Sol 사용료 한도를 확인해야 해요.', // 예산 설정 원인을 모델 오류와 구분해요.
  qwen_unavailable: '27B 서버가 꺼져 있거나 준비 중이에요.', // 일시적인 미준비도 간단히 알려줘요.
  qwen_model_mismatch: '지정된 27B 모델이 준비되지 않았어요.', // 다른 가중치를 준비 완료로 표시하지 않아요.
  models_paused: '운영자가 모델 사용을 일시 중지했어요.', // 운영 설정을 기술 오류로 읽지 않게 해요.
  backend_not_configured: '모델 서버 연결 설정이 필요해요.', // 설정 전에는 문의를 받을 수 없어요.
  backend_unreachable: '모델 서버에 연결할 수 없어요.', // 실제 연결 조회가 실패했어요.
  quota_closed: '공용 질문 회차가 종료됐어요.', // 운영자가 다시 열면 상태도 갱신돼요.
}; // 상세 주소나 내부 예외 메시지는 보여주지 않아요.
const manual = '/manual/epson_l6490_l6460_ko_NPD6592-03.pdf'; // 원본 PDF의 현재 쪽을 열어요.
const state = { mode: 'choice', choice: null, product: '', choosing: false, free: null, busy: false, health: null, checking: false, statusError: false }; // 선택형과 자유형의 상태를 독립적으로 유지해요.
const search = $('#option-filter'); // 현재 목록의 브라우저 안 검색에만 사용해요.
let filterScreen = ''; // 다음 화면에 들어오면 이전 검색어를 다시 사용하지 않아요.

function element(tag, classes, text) { // 사용자 제공 문자열을 HTML 없이 표시해요.
  const item = document.createElement(tag); // 같은 페이지에서 안전한 요소를 만들어요.
  if (classes) item.className = classes; // 필요한 표시 스타일을 붙여요.
  if (text !== undefined) item.textContent = text; // 고객 문장을 스크립트로 해석하지 않아요.
  return item; // 생성한 실제 화면 요소를 반환해요.
} // 텍스트와 링크의 책임을 분리해요.

function icon(name) { // 같은 UI 아이콘 데이터에서 필요한 모양을 선택해요.
  const namespace = 'http://www.w3.org/2000/svg'; // 페이지에 선언한 아이콘을 참조해요.
  const graphic = document.createElementNS(namespace, 'svg'); // 단순 장식용 아이콘을 만들어요.
  const shape = document.createElementNS(namespace, 'use'); // 해당 모양만 불러와요.
  shape.setAttribute('href', '#i-' + name); // 고정된 이름만 이 함수로 들어와요.
  graphic.setAttribute('aria-hidden', 'true'); // 텍스트 버튼 이름과 중복해 읽지 않아요.
  graphic.append(shape); // 화면에 표시할 아이콘을 준비해요.
  return graphic; // 아이콘의 크기는 스타일에서 계산해요.
} // 외부 아이콘 주소를 요청하지 않아요.

async function api(route, payload) { // 같은 앱에서 만든 상담 API만 사용해요.
  const started = route === '/api/free/message' ? performance.now() : null; // 자유 대화 전송부터 응답 수신까지 브라우저에서 잴 때만 써요.
  let result; // 네트워크 연결과 앱의 응답 오류를 구분해요.
  try { result = await fetch(route, { method: payload === undefined ? 'GET' : 'POST', headers: payload === undefined ? {} : { 'Content-Type': 'application/json' }, body: payload === undefined ? undefined : JSON.stringify(payload), cache: 'no-store' }); } catch { throw new Error('앱 서버에 연결할 수 없어요. 연결이 돌아오면 다시 시도해 주세요.'); } // 서버가 꺼진 경우 영어 오류 대신 현재 할 수 있는 조작을 알려줘요.
  const data = await result.json(); // 서버 응답의 승인 본문과 상태를 가져와요.
  if (data.quota) acceptQuota(data.quota); // 실제 전송과 실패에서 돌려받은 서버의 한도를 반영해요.
  if (!result.ok) throw Object.assign(new Error(data.error || '현재 상담을 진행할 수 없어요.'), { code: data.code }); // 세션 만료와 마감을 구분해요.
  if (started !== null) data.roundTripMs = performance.now() - started; // 실제 응답을 읽은 시각에 소요 시간을 확정해요.
  return data; // 고객 화면에 필요한 필드만 사용해요.
} // 실패 때 숨은 재호출을 하지 않아요.

function error(text = '') { // 실패한 조작을 사용자에게 바로 보여줘요.
  $('#error').textContent = text; // 외부 HTML을 사용하지 않아요.
  $('#error').hidden = !text; // 정상 동작일 때는 오류 공간이 없어요.
} // 선택 방식이 바뀔 때 오래된 오류를 지워요.

function appendAnswer(target, text, pages, visuals = []) { // 승인 근거 쪽과 검증된 응답을 같은 카드에 표시해요.
  const unique = [...new Set((pages || []).filter((page) => Number.isInteger(page) && page >= 1 && page <= 300))]; // 실제 숫자 쪽수만 골라요.
  const annotated = unique.length ? text.replace(/\s*\[근거 ID:[^\]\r\n]+\]/g, '') : text; // 같은 출처가 칩에 있을 때 내부 별칭을 본문에서 가려요.
  target.append(element('p', 'answer-text', annotated)); // 실제 고객에게 전달되는 기술 문장은 가공하지 않아요.
  if (unique.length) { // 적용되는 출처가 있을 때만 링크를 보여줘요.
    const sources = element('div', 'sources'); // 매뉴얼 쪽 칩이 들어갈 영역이에요.
    for (const page of unique) { // 선택지·모델 응답에 실제 나온 쪽만 나열해요.
      const link = element('a', '', '설명서 ' + page + '쪽'); // 의미가 분명한 링크 이름을 붙여요.
      link.href = manual + '#page=' + page; // 다른 주소를 답변에서 받아서 열지 않아요.
      link.target = '_blank'; // 읽고 있던 선택·대화의 상태를 유지해요.
      link.rel = 'noopener'; // 외부 새 탭에서 현재 상담 창에 접근하지 않아요.
      sources.append(link); // 현재 응답에 붙는 링크예요.
    } // 중복 페이지 링크는 추가하지 않아요.
    target.append(sources); // 답변과 근거를 함께 읽을 수 있게 해요.
  } // 답변에 매뉴얼 표시가 없으면 빈 출처 목록을 만들지 않아요.
  for (const page of new Set(visuals.filter((value) => Number.isInteger(value) && value >= 1 && value <= 300))) { // 원형 선택 엔진이 제공한 그림만 붙여요.
    const image = element('img', 'manual-visual'); // 그림의 비율을 유지해요.
    image.src = '/assets/page_' + String(page).padStart(3, '0') + '.jpg'; // 허용된 기존 매뉴얼 그림 경로예요.
    image.alt = '제품 설명서 ' + page + '쪽 그림'; // 그림의 출처를 스크린 리더에서 읽을 수 있어요.
    image.loading = 'lazy'; // 실제로 읽는 위치의 그림만 적재해요.
    target.append(image); // 보존한 매뉴얼 자료예요.
  } // 임의 이미지 URL은 읽지 않아요.
} // 고객이 답변의 실제 제품 근거를 확인해요.

function utilityChoice(item) { // 문의 해결과 직접 관련이 없는 보조 조작을 구분해요.
  return ['END', 'BACK', 'RESET', 'NEW_DEVICE', 'CONSULT', 'PRODUCT:OTHER'].includes(item.id); // 원래 엔진의 ID·레이블은 바꾸지 않아요.
} // 기타 새 조작은 기존 선택 내용 그대로 표시합니다.

function optionButton(item, product, utility = false) { // 받은 원형 선택 하나를 실제 버튼에 연결해요.
  const button = element('button', utility ? 'utility-option' : product ? 'option product' : 'option'); // 현재 조작의 중요도에 맞는 모양을 적용해요.
  button.type = 'button'; // 독립된 클릭은 환경 설정 폼을 제출하지 않아요.
  button.disabled = state.choosing; // 요청이 끝나기 전에 같은 선택을 두 번 보내지 않아요.
  button.addEventListener('click', () => choose(item)); // 원형 엔진이 실제 전달한 ID를 사용해요.
  if (utility) { button.textContent = item.label; return button; } // 제품 변경과 종료를 실제 레이블로 보여줘요.
  const tile = element('span', 'option-icon'); // 제품 아이콘과 문의 아이콘을 작게 보조해요.
  tile.append(icon(product ? 'print' : 'list')); // 특정 기기의 실물 외관을 추정하지 않아요.
  const label = element('span'); // 긴 문의와 모델 이름을 알맞은 위계로 보여줘요.
  if (product && item.label.endsWith(' Series')) { // 실제 제품 옵션에 있는 말만 두 줄로 표시해요.
    label.append(element('strong', 'product-name', item.label.slice(0, -7)), element('span', 'product-series', 'Series')); // 정확한 모델 번호를 먼저 읽을 수 있어요.
    button.setAttribute('aria-label', item.label); // 화면 읽기에서는 제품명 전체를 읽어요.
  } else label.textContent = item.label; // 고객에게 안내하는 문의 이름을 줄이지 않아요.
  button.append(tile, label, icon('chevron')); // 선택하면 다음 화면을 열 수 있어요.
  return button; // 글자 내용은 모두 텍스트로만 넣어요.
} // 서버에 없는 추천 경로나 상담 제목을 만들지 않아요.

function renderOptions() { // 실제 현행 선택지 목록에 간단한 필터를 적용해요.
  if (!state.choice) return; // 조회 완료 전에는 임의 메뉴를 보여주지 않아요.
  const { kind, options } = state.choice; // 화면 종류와 원본 선택지를 구분해요.
  const list = $('#options'); // 주요 선택만 기본 칼럼에 들어가요.
  const utilityList = $('#utility-options'); // 제품 변경·종료는 아래쪽에 계속 접근 가능해요.
  const available = options.filter((item) => !utilityChoice(item)); // 사용자가 실제 선택할 수 있는 문의만 검색해요.
  const utilities = options.filter(utilityChoice); // 보조 조작은 검색어와 무관하게 유지해요.
  const searchable = kind !== 'product' && available.length >= 8; // 항목이 많은 화면에만 검색을 제공해요.
  const terms = searchable ? search.value.normalize('NFKC').toLowerCase().trim().split(/\s+/).filter(Boolean) : []; // 현재 목록에서 찾는 글자만 사용해요.
  const matches = available.filter((item) => terms.every((term) => item.label.normalize('NFKC').toLowerCase().includes(term))); // 검색을 서버 요청이나 모델 호출로 바꾸지 않아요.
  $('#options-search').hidden = !searchable; // 제품 두 개나 짧은 후속 단계는 바로 고르게 해요.
  $('#option-count').textContent = matches.length + '개'; // 읽는 도중에도 일치한 항목 수를 알 수 있어요.
  $('#no-options').hidden = !terms.length || matches.length > 0; // 실제 검색 결과가 0개인 경우에만 다음 방법을 안내해요.
  list.classList.toggle('product-options', kind === 'product'); // 첫 화면에 모델명 중심의 큰 카드를 사용해요.
  list.replaceChildren(...matches.map((item) => optionButton(item, kind === 'product'))); // 현재 화면에 존재하는 항목만 버튼이 돼요.
  utilityList.hidden = !utilities.length; // 필요할 때만 보조 조작의 구분선이 보입니다.
  utilityList.replaceChildren(...utilities.map((item) => optionButton(item, false, true))); // 옵션 이름과 선택 동작을 보존해요.
  list.setAttribute('aria-busy', String(state.choosing)); // 클릭 대기 상태를 화면 읽기에도 반영해요.
} // 고객이 입력한 문의를 검색엔진이나 모델에 보내지 않아요.

function renderChoice() { // 기존 엔진이 준 화면을 버튼과 답변으로 표시해요.
  if (!state.choice) return; // 아직 첫 선택 항목을 받는 중이에요.
  const { id, kind, title, answer, pages, visuals } = state.choice; // 엔진이 제공한 실제 공개 결과예요.
  if (filterScreen !== id) { filterScreen = id; search.value = ''; } // 검색어를 새 화면으로 가져가지 않아요.
  $('#choice-title').textContent = title; // 기존 기술 질문과 선택 상태를 그대로 유지해요.
  $('#choice-stage').textContent = answer ? '안내' : kind === 'product' ? '제품 선택' : '문의 선택'; // 화면을 열자마자 지금 단계가 보여요.
  const box = $('#choice-answer'); // 승인된 저장답변이 있는 결과 영역이에요.
  box.replaceChildren(); // 이전 단계의 문장이 계속 보이게 두지 않아요.
  box.hidden = !answer; // 다시 고를 화면에는 빈 결과 카드를 만들지 않아요.
  if (answer) appendAnswer(box, answer, pages, visuals); // 실제 승인 설명서와 함께 본문을 표시해요.
  renderOptions(); // 현재 문의와 보조 조작을 분리해요.
  $('#hero').hidden = state.mode !== 'choice' || kind !== 'product'; // 기술 안내가 앨범처럼 소개 제목을 반복하지 않게 해요.
  updateDevice(); // 이 진입점에 실제 선택한 기기만 보여요.
} // 상담의 원형 상태와 응답 정책은 재해석하지 않아요.

function updateDevice() { // 모드별 사실을 따로 표시해요.
  const device = state.mode === 'choice' ? state.product : (state.free?.environment?.product_model ?? setup.elements.product_model.value); // 자유형 설정을 고르는 즉시 표시하고 상담 중에는 해당 세션의 모델을 사용해요.
  $('#current-device').textContent = device || '기기 선택 전'; // 다른 상담에서 선택한 제품을 자동으로 채우지 않아요.
} // 따로 보존한 설명과 이력을 섞지 않아요.

async function choiceRequest(route, payload, update) { // 연속 선택과 초기화의 중복을 막는 공통 진입점이에요.
  if (state.choosing) return; // 기존 단계가 응답할 때까지 기다려요.
  state.choosing = true; // 준비 중인 버튼을 먼저 비활성화해요.
  if (state.choice) renderChoice(); // 이전 화면에서는 선택을 잠가요.
  error(); // 이전 단계의 오류를 지워요.
  let completed = false; // 성공한 요청만 다음 제목으로 초점을 옮겨요.
  try { state.choice = await api(route, payload); update(); completed = true; } catch (e) { if (state.mode === 'choice') error(e.message); } finally { state.choosing = false; } // 실제 서버가 반환한 그 화면만 사용해요.
  if (state.mode === 'choice') { // 응답 대기 중 탭을 바꿨으면 초점을 강제로 옮기지 않아요.
    if (state.choice) renderChoice(); // 다음 실제 화면을 그려요.
    else { $('#options').setAttribute('aria-busy', 'false'); $('#options').replaceChildren(element('p', 'muted', '새 상담 시작을 눌러 다시 시도해 주세요.')); } // 연결 실패 뒤 다시 시도할 방법을 안내해요.
    if (completed && route !== '/api/choice/start') $('#choice-title').focus(); // 키보드·화면 읽기에서 다음 질문을 바로 읽어요.
  } // 첫 상세 질문으로 이동해요.
} // 준비된 시작에는 모델 호출이 없어요.

function startChoice() { return choiceRequest('/api/choice/start', {}, () => { state.product = ''; }); } // 이번 모드의 상태만 초기화해요.
function choose(item) { // 현재 실제로 제공한 선택 하나를 전달해요.
  const wasProduct = state.choice.kind === 'product'; // 모델을 고르는 화면에서만 레이블을 업데이트해요.
  return choiceRequest('/api/choice/choose', { screen_id: state.choice.id, choice_id: item.id }, () => { if (wasProduct) state.product = item.id === 'PRODUCT:OTHER' || !item.id.startsWith('PRODUCT:') ? '' : item.label; if (state.choice.kind === 'product') state.product = ''; }); // 성공한 선택 이후에만 상태 정보를 바꿔요.
} // 임의 선택 ID를 만들어 제출하지 않아요.

function acceptQuota(next) { // 늦게 도착한 상태 응답이 이전 회차나 높은 잔여 수를 덮지 않게 해요.
  const current = state.health?.quota; // 고객 화면에 반영된 최신 공용 장부예요.
  if (current && (next.round < current.round || (next.round === current.round && (next.remaining > current.remaining || (!current.finishing && !current.open && next.finishing))))) return false; // 동일 회차의 잔여 수와 마감 상태는 되돌리지 않아요.
  state.health = { ...state.health, quota: next }; // 화면에 필요한 최신 회차의 잔여 수를 보관해요.
  return true; // 상태 조회가 같은 회차의 준비 여부를 반영할 수 있게 알려요.
} // 초기화는 운영자가 새 회차를 열었을 때만 보여줘요.

function renderHint() { // 선택 상담과 자유 대화를 오갈 때 실제로 가능한 다음 행동을 안내해요.
  const free = state.mode === 'free'; // 지금 보고 있는 상담 화면을 확인해요.
  const full = state.health?.mode === 'full'; // 서버에서 확인한 실행 모드로 문구를 정해요.
  $('#hint-title').textContent = free ? '목록을 보고 찾고 싶나요?' : full ? '목록에 맞는 항목이 없나요?' : '자유 대화가 궁금한가요?'; // 선택 상담의 다음 단계를 안내해요.
  $('#hint-description').textContent = free ? '제품과 문의를 골라 준비된 안내를 바로 볼 수 있어요.' : full ? '증상이나 궁금한 점을 직접 적어보세요.' : 'Sol과 27B의 이용 조건을 확인해 보세요.'; // 기본 모드에서 모델에 직접 질문할 수 있다고 표시하지 않아요.
  $('#mode-switch').textContent = free ? '선택 상담으로 이동' : '자유 대화로 이동'; // 어떤 화면이 열릴지 버튼에서 알려요.
} // 상담 화면 전환 안내를 마쳐요.

function renderAvailability() { // 두 모델과 공용 질문 잔여 수를 보여줘요.
  const basic = state.health?.mode === 'basic'; // 기본 모드는 모델 상태나 할당량에 관계없이 선택 상담만 제공해요.
  const quota = basic ? null : state.health?.quota; // 완전 구현 모드에서만 서버의 실제 질문 수를 사용해요.
  $('#free-mode').textContent = basic ? '자유 대화 · 기본 모드' : state.health?.mode === 'full' ? '자유 대화 · 완전 구현 모드' : '자유 대화'; // 화면을 유지하면서 실행 모드를 알려요.
  for (const field of document.querySelectorAll('.setup-grid input, .setup-grid select')) { // 기본 모드에서는 기기 정보를 받을 필요가 없어요.
    field.disabled = basic || (field.name === 'os_version' && setup.elements.os_family.value === 'not_applicable'); // 운영체제가 없는 기기에서는 버전 입력을 계속 막아요.
  } // 기기 정보 입력란을 실제 모드에 맞춰요.
  const models = state.statusError ? {} : state.health?.models || {}; // 오래된 연결을 지금도 이용 가능하다고 표시하지 않아요.
  const quotaNotice = $('#free-quota'); // 질문 상한이 화면에서 보이는 위치예요.
  const caption = basic ? '기본 모드에서는 선택 상담만 이용할 수 있어요. 자유 대화는 서버 설정 후 Start-Full.cmd로 실행해 주세요.' : !quota ? '남은 질문 수를 확인하지 못했어요.' : quota.open ? '앱 전체 남은 질문 ' + quota.remaining + '/' + quota.limit + '회 · 두 모델 공용' : '자유 대화가 닫혔어요. 운영자가 다시 열면 이용할 수 있어요.'; // 현재 이용 상태를 바로 설명해요.
  if (quotaNotice.textContent !== caption) quotaNotice.textContent = caption; // 같은 문장을 주기적으로 다시 읽지 않게 해요.
  for (const name of Object.keys(modelNames)) { // 사용자에게 표시하는 실제 모델 둘이에요.
    const available = Boolean(quota?.open && models[name]); // 공용 회차와 모델이 모두 열려야 해요.
    const radio = $('input[name="model"][value="' + name + '"]'); // 모델별로 실제 선택 버튼을 찾아요.
    radio.disabled = !available; // 연결이 확인되기 전까지 해당 모델 선택을 막아요.
    if (basic) radio.checked = false; // 기본 모드는 어느 모델도 미리 선택하지 않아요.
    const reason = basic ? basicReasons[name] : state.statusError ? '앱 서버 상태를 확인할 수 없어요.' : quota && !quota.open ? statusReasons.quota_closed : quota && !available ? statusReasons[state.health?.modelReasons?.[name]] || '모델 연결이 아직 준비되지 않았어요.' : ''; // 알려진 연결 이유를 현재 상태에 맞춰 골라요.
    const label = basic ? '이용 불가' : available ? '이용 가능' : state.statusError ? '확인 불가' : !quota ? '확인 중' : !quota.open ? '종료' : '이용 불가'; // 조회 실패와 실제 미준비를 구분해요.
    for (const item of document.querySelectorAll('[data-model-status="' + name + '"]')) { // 기기 설정과 진행 중인 대화의 상태를 같이 갱신해요.
      if (item.textContent !== label) item.textContent = label; // 같은 상태를 반복해서 읽지 않아요.
      item.classList.toggle('ready', available); // 실제 준비 상태에만 준비 스타일을 적용해요.
    } // 창이 바뀌어도 상태가 서로 다르지 않게 해요.
    for (const item of document.querySelectorAll('[data-model-reason="' + name + '"]')) { // 각 모델의 짧은 미준비 이유를 모델 옆에 둬요.
      if (item.textContent !== reason) item.textContent = reason; // 내용이 바뀐 경우만 업데이트해요.
      item.hidden = !reason; // 준비 상태에 불필요한 이유를 표시하지 않아요.
    } // 환경 입력란에서는 원래 표시 위치를 보존해요.
  } // 사용자가 모델별 상태를 비교할 수 있어요.
  const requested = new FormData(setup).get('model'); // 선택한 해당 모델을 확인해요.
  $('#start-free').disabled = !quota?.open || !models[requested] || state.busy; // 시작하려면 운영 회차와 모델이 모두 준비되어야 해요.
  const canAsk = Boolean(quota?.open && state.free && models[state.free.model] && state.free.quota.round === quota.round && !state.free.invalid && !state.busy); // 지난 회차나 중단된 모델로 질문하지 않아요.
  $('#question').disabled = !canAsk; // 닫힌 동안 추가 입력을 막고 답변은 그대로 보여줘요.
  $('#composer button').disabled = !canAsk; // 마지막 답변 아래에서는 전송 버튼도 닫아요.
  const notice = $('#free-connection'); // 두 모델이 모두 연결되지 않은 경우를 알리는 곳이에요.
  const reconnect = state.free && quota?.open && (state.free.invalid || state.free.quota.round !== quota.round); // 이전 세션을 새 회차에 이어 쓰지 않아요.
  notice.hidden = !reconnect; // 모델 문제는 각 상태에서 알려주고 여기는 새 상담 안내에 써요.
  notice.textContent = reconnect ? '새 상담을 눌러 현재 회차에서 다시 연결해 주세요.' : ''; // 이전 회차에 보낸 대화를 그대로 읽을 수 있어요.
} // 상태 확인만으로 모델 호출이 발생하지 않아요.

async function refreshStatus() { // 앱 서버에서 준비 상태를 새로 읽어요.
  if (state.checking) return; // 진행 중인 자동 조회와 겹치지 않아요.
  state.checking = true; // 화면을 여는 시점과 주기 갱신이 겹칠 수 있어요.
  try { // 실제 서버에 연결해 두 모델을 확인해요.
    const latest = await api('/api/status'); // 생성 요청 없이 모델과 회차 상태를 같이 읽어요.
    if (latest.mode === 'basic') { // 기본 모드 응답은 질문 회차 정보가 없어도 돼요.
      state.health = { mode: 'basic', models: {} }; // 이전 모델 연결과 질문 회차를 사용하지 않아요.
    } else if (!latest.quota) { // 완전 구현 모드는 서버가 관리하는 회차가 필요해요.
      throw new Error('질문 회차를 확인할 수 없어요.'); // 연결할 수 없는 상태를 기존 오류 안내로 전달해요.
    } else if (acceptQuota(latest.quota)) { // 늦게 도착한 이전 회차 응답이 최신 정보를 바꾸지 않도록 해요.
      Object.assign(state.health, { mode: 'full', models: latest.models, modelReasons: latest.modelReasons }); // 원본 앱의 모델별 상태와 연결 사유를 반영해요.
    } // 실행 모드별 상태 처리를 마쳐요.
    if (state.mode === 'choice') renderHint(); // 선택 상담을 이용 중이면 모드에 맞는 안내 문구를 보여줘요.
    state.statusError = false; // 다음 조회가 성공하면 모델 상태를 바로 표시해요.
  } catch { state.statusError = true; } finally { state.checking = false; } // 조회 오류는 앱에 보여주되 자동 갱신은 다음에도 시도해요.
  renderAvailability(); // 모델 두 개의 상태를 각각 업데이트해요.
} // 외부 모델을 직접 호출하지 않아요.

function switchMode(mode, focus = true) { // 한 화면에서 원하는 상담 방식을 열어요.
  state.mode = mode; // 두 모드 중 화면 하나만 활성화해요.
  error(); // 이전 사용자 행동의 오류를 다른 모드로 옮기지 않아요.
  for (const button of modeButtons) button.setAttribute('aria-pressed', String(button.dataset.mode === mode)); // 키보드와 화면 읽기에서 활성 방식을 알려요.
  const free = mode === 'free'; // 고정된 모드 이름만 사용해요.
  $('#choice-panel').hidden = free; // 선택형의 화면과 세션은 독립적으로 남겨요.
  $('#free-panel').hidden = !free; // 자유형의 질문과 환경을 구분해요.
  $('#hero').hidden = free || Boolean(state.choice && state.choice.kind !== 'product'); // 첫 선택 화면에서만 사진과 제품을 소개해요.
  renderHint(); // 현재 모드에 맞춰 반대쪽 상담으로 이동하는 안내를 갱신해요.
  if (free) void refreshStatus(); // 자유형으로 돌아오면 공용 한도를 다시 확인해요.
  if (!free && !state.choice && !state.choosing) void startChoice(); // 연결 실패 뒤에도 새 선택 상담을 시작할 수 있어요.
  if (!free && state.choice) renderChoice(); // 탭 전환 중 답변이 도착해도 최신 화면을 그려요.
  updateDevice(); // 현재 모드에서만 확인한 기기 사실을 표시해요.
  if (focus) $(free ? '#free-title' : '#choice-title').focus(); // 전환 후 현재 화면 제목으로 키보드 초점을 옮겨요.
} // 선택 상태를 자유문장으로 바꾸지 않아요.

function showChat(isActive) { // 설정 화면과 질문 화면을 전환해요.
  setup.hidden = isActive; // 환경 확인 후에는 자유로운 질문 입력 화면만 표시해요.
  $('#chat').hidden = !isActive; // 실제 백엔드에서 세션이 열린 경우에만 표시해요.
  $('#free-title').textContent = isActive ? '무엇이 궁금하세요?' : '기기 정보 확인'; // 다음에 가능한 조작을 알려요.
  updateDevice(); // 모드마다 확인한 제품을 표시해요.
  renderAvailability(); // 준비에 필요한 시작 상태를 계산해요.
} // 동일 세션 안에서 모델을 자동 교체하지 않아요.

function message(speaker, text, pages = [], modifier = '') { // 이 화면에서 실제 오간 문장을 표시해요.
  const item = element('article', 'message ' + modifier); // 사용자·상담기·대기 메시지를 구분해요.
  item.append(element('p', 'speaker', speaker)); // 보조기기에서도 화자를 확인해요.
  appendAnswer(item, text, pages); // 고객 질문은 링크가 별도로 없고, 답변은 검증된 링크를 표시해요.
  const list = $('#messages'); // 현재 브라우저 화면에서 관리하는 하나의 대화예요.
  list.append(item); // 최신 문장을 목록 마지막에 놓아요.
  list.scrollTop = list.scrollHeight; // 마지막 응답까지 볼 수 있게 해요.
  return item; // 생성 중 표시는 완료 후 제거할 수 있어요.
} // 모델 내부 추론은 화면에서 사용하지 않아요.

function osField() { // 운영체제 해당 없음에는 별도 버전이 없어요.
  const version = setup.elements.os_version; // 잘못된 두 필드 조합을 방지해요.
  const notApplicable = setup.elements.os_family.value === 'not_applicable'; // 사용자가 직접 해당 없음을 고른 경우예요.
  version.disabled = notApplicable; // 해당할 수 없는 값을 입력받지 않아요.
  if (notApplicable) version.value = ''; // 제출 함수에서 원래 계약의 값을 지정해요.
} // 다른 기기의 OS를 추정하지 않아요.

setup.addEventListener('change', () => { osField(); updateDevice(); renderAvailability(); }); // 모델을 선택하면 오른쪽 기기 카드에 즉시 반영해요.
setup.addEventListener('submit', async (event) => { // 최초 환경과 모델 선택을 실제 API로 보내요.
  event.preventDefault(); // 브라우저가 다른 주소로 이동하지 않아요.
  if (state.busy || state.statusError || state.health?.mode !== 'full' || !state.health.quota?.open) return; // 서버가 확인한 완전 구현 모드의 열린 회차에서만 제출해요.
  const form = new FormData(setup); // 고객이 지금 입력한 선택값을 읽어요.
  const model = form.get('model'); // 선택한 하나의 모델만 요청해요.
  if (!model || !state.health.models?.[model]) return; // 선택한 모델의 연결이 확인된 경우만 시작해요.
  const environment = Object.fromEntries(['product_model', 'client_device', 'os_family', 'os_version', 'connection_method'].map((key) => [key, String(form.get(key) || '').trim()])); // 네 환경 묶음의 다섯 필드를 정확히 개별 전달해요.
  if (environment.os_family === 'not_applicable') environment.os_version = 'not_applicable'; // OS가 없는 경우 원래 공개 계약을 만족해요.
  state.busy = true; // 준비 중에는 중복 제출되지 않아요.
  renderAvailability(); // 시작 버튼을 끄고 기다려요.
  error(); // 같은 화면의 오래된 오류를 지워요.
  try { // 실제 서버가 세션 시작을 확인할 때만 채팅을 보여줘요.
    state.free = await api('/api/free/start', { model, environment }); // 환경과 원하는 모델만 보내요.
    $('#chat-device').textContent = environment.product_model + ' · ' + environment.client_device; // 실제 고객 환경을 보여줘요.
    $('#chat-model').textContent = modelNames[model]; // 모델을 앞으로 이 세션에 고정해요.
    $('#messages').replaceChildren(); // 새 상담에서 기존 이력을 다시 전송하지 않아요.
    showChat(true); // 실제로 연결된 질문 입력 화면을 열어요.
  } catch (e) { if (state.mode === 'free') error(e.message); } finally { state.busy = false; renderAvailability(); } // 종료 상태를 유지하면서 진행 중 표시만 해제해요.
  if (state.mode === 'free' && !$('#question').disabled) $('#question').focus(); // 사용 가능한 입력 칸에 초점을 맞춰요.
}); // 시작 자체는 고객 답변을 생성하지 않아요.

$('#question').addEventListener('keydown', (event) => { // 입력란에서 Enter로 질문을 보내요.
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return; // Shift+Enter는 줄바꿈이고 한글 조합 확정만 눌러도 전송되지 않아요.
  if (event.ctrlKey || event.metaKey || event.altKey) return; // 다른 키 조합의 동작을 바꾸지 않아요.
  event.preventDefault(); // 일반 Enter로 줄이 나뉘지 않아요.
  if (!event.repeat && !event.currentTarget.disabled) composer.requestSubmit(); // 키 반복을 무시하고 버튼과 같은 검증을 거쳐요.
}); // 전송 상태와 입력 검증은 폼에서 처리해요.

composer.addEventListener('submit', async (event) => { // 현재 대화에 질문 한 번을 추가해요.
  event.preventDefault(); // 기존 화면에 표시 중인 이력을 유지해요.
  const input = $('#question'); // 실제 입력 칸을 읽어요.
  const question = input.value.trim(); // 빈 질문은 보내지 않아요.
  if (!question || input.disabled || state.busy || state.health?.mode !== 'full') return; // 공용 회차에 연결된 대화에서만 보낼 수 있어요.
  state.busy = true; // 새 상담도 답변 도중 시작하지 않게 해요.
  renderAvailability(); // 같은 질문을 클릭으로 두 번 보내지 않아요.
  error(); // 이전 상담 오류 배너를 지워요.
  message('나', question, [], 'user'); // 한 고객의 현재 질문을 바로 화면에 표시해요.
  input.value = ''; // 보낸 문장을 입력 칸에서 비워요.
  const pending = message('복합기 케어', '매뉴얼 근거를 확인하고 있어요.', [], 'pending'); // 고객이 처리 중임을 알 수 있어요.
  try { // 기존 RAG 검사를 마친 고객용 답변만 표시해요.
    const result = await api('/api/free/message', { message: question }); // 내부 모델·턴번호·대화 원형은 브라우저가 결정하지 않아요.
    pending.remove(); // 더 이상 기다리는 안내가 필요하지 않아요.
    const answer = message('복합기 케어', result.answer, result.pages); // 서버가 검증한 제품 설명서 링크만 표시해요.
    answer.dataset.roundTripMs = result.roundTripMs.toFixed(1); // 실제 검수·시연에서는 이 응답의 실측 시간을 확인할 수 있어요.
  } catch (e) { pending.remove(); message('복합기 케어', e.message); if (e.code === 'session_required') state.free.invalid = true; if (e.code === 'model_unavailable') void refreshStatus(); } finally { state.busy = false; renderAvailability(); } // 실패했거나 한도가 다 찬 경우 자동 재전송하지 않아요.
  if (state.mode === 'free' && !input.disabled) input.focus(); // 열린 회차에서만 다시 입력할 수 있어요.
}); // 전체 상담 기록을 브라우저 저장소에 쓰지 않아요.

for (const button of modeButtons) button.addEventListener('click', () => switchMode(button.dataset.mode)); // 사이드 메뉴에서 언제든 상담 방식을 오갈 수 있어요.
$('#mode-switch').addEventListener('click', () => switchMode(state.mode === 'choice' ? 'free' : 'choice')); // 답변 형태를 바꾸는 가시적인 대안이에요.
$('#go-home').addEventListener('click', () => { switchMode('choice', false); void startChoice(); }); // 지원 홈은 제품 선택에서 다시 시작해요.
search.addEventListener('input', renderOptions); // 타이핑 중에는 서버를 호출하지 않고 현재 선택지만 좁혀요.
$('#reset').addEventListener('click', async () => { // 현재 모드에서만 명시적인 새 상담을 시작해요.
  if (state.mode === 'choice') { void startChoice(); return; } // 자유형 대화는 두고 선택형만 새로 시작해요.
  if (state.busy) { error('현재 답변을 기다린 뒤 새 상담을 시작해 주세요.'); return; } // 답변 도중 세션을 교체하지 않아요.
  if (state.free && !window.confirm('새 상담을 시작하면 현재 자유 대화가 끝나요.')) return; // 계속하던 대화를 실수로 닫지 않아요.
  if (state.free && state.health?.mode === 'full') { // 아직 서버에서 대화 중일 때 실제로 종료해요.
    state.busy = true; // 같은 종료를 동시에 보내지 않아요.
    try { await api('/api/free/end', {}); } catch (e) { error(e.message); return; } finally { state.busy = false; renderAvailability(); } // 개인 대화 종료는 공용 회차를 다시 열지 않아요.
  } // 서버 종료 확인 후에만 화면을 초기화해요.
  state.free = null; // 새 세션에는 이전 환경과 대화가 자동으로 들어가지 않아요.
  $('#messages').replaceChildren(); // 현재 화면에서 종료한 대화를 숨겨요.
  setup.reset(); // 고객이 새 환경과 모델을 직접 고르게 해요.
  osField(); // 초기 폼 상태를 다시 준비해요.
  showChat(false); // 선택할 모델과 환경 화면을 다시 표시해요.
  error(); // 이전 문의의 오류를 지워요.
}); // 두 개의 서버 세션을 하나로 합치지 않아요.
void startChoice().then(refreshStatus); // 먼저 선택 상담 세션을 연 뒤 서버의 실행 모드와 모델 상태를 확인해요.
window.setInterval(() => { if (state.mode === 'free' && !document.hidden) void refreshStatus(); }, 4000); // 다른 방문자가 사용한 횟수나 마감도 표시해요.
document.addEventListener('visibilitychange', () => { if (state.mode === 'free' && !document.hidden) void refreshStatus(); }); // 잠시 떠난 탭이 보이면 최신 회차를 확인해요.
