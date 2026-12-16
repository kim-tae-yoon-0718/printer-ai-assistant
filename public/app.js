// #@title 복합기 케어 사용 화면
// #@markdown 기기와 문의를 선택하거나 본인의 모델에 연결해 설명서 출처와 함께 답변을 확인합니다.
'use strict'; // 지역 변수 오타를 막습니다.
const el = id => document.getElementById(id); // 고정 화면 요소를 찾습니다.
const make = (tag,text,style = '') => { // 텍스트를 HTML로 해석하지 않습니다.
  const node = document.createElement(tag); // 새 표시 요소를 만듭니다.
  node.textContent = text; // 서버와 사용자의 문장을 그대로 담습니다.
  node.className = style; // 용도별 모양을 지정합니다.
  return node; // 완성한 요소를 반환합니다.
}; // 텍스트 요소 생성 끝입니다.
let token = ''; // 현재 탭 메모리에만 연결 번호를 둡니다.
let ids = []; // 재현할 고객 선택 경로입니다.
let current, directory = [], manual = false, loading = false; // 현재 화면과 검색 자료입니다.
function warn(message = '') { // 오류를 현재 화면에 표시합니다.
  el('error').textContent = message; // 오류 전문 대신 고객용 메시지를 씁니다.
  el('error').hidden = !message; // 해결되면 숨깁니다.
  if (message) el('error').scrollIntoView({block:'nearest'}); // 작은 화면에서도 확인할 수 있게 합니다.
} // 경고 표시 끝입니다.
async function request(route,body) { // 서버 주소를 바꿀 수 없는 로컬 요청입니다.
  const headers = {'Content-Type':'application/json'}; // 고정된 데이터 형식으로 보냅니다.
  if (token && route !== 'choice') headers['X-Session'] = token; // 선택 상담에는 AI 연결 정보가 필요 없습니다.
  let response; // 네트워크 실패와 앱 오류를 나눕니다.
  try { response = await fetch('/api/'+route,body ? {method:'POST',headers,body:JSON.stringify(body),redirect:'error'} : {}); } // 다른 주소로 전달하지 않습니다.
  catch { throw new Error('로컬 앱과 연결이 끊겼습니다. 실행 창을 확인하고 다시 시도해 주세요.'); } // 로컬 앱 복구 방법입니다.
  const data = await response.json(); // 표시할 값을 받습니다.
  if (response.status === 401) setSession('',''); // 만료된 연결을 화면에서도 비웁니다.
  if (!response.ok) throw new Error(data.error || '요청을 처리하지 못했습니다.'); // 실패한 응답은 답변으로 표시하지 않습니다.
  return data; // 정상 응답을 호출한 화면에 제공합니다.
} // 요청 처리 끝입니다.
function chooseMode(chat) { // 대화 상태는 보관하고 화면만 전환합니다.
  el('pick').setAttribute('aria-pressed',String(!chat)); // 선택 상담의 활성 상태입니다.
  el('talk').setAttribute('aria-pressed',String(chat)); // 자유 대화의 활성 상태입니다.
  el('guide').hidden = chat; // 현재 사용하지 않는 영역을 감춥니다.
  el('chat').hidden = !chat; // 자유 대화 입력을 표시합니다.
  warn(); // 이전 탭의 경고를 지웁니다.
} // 방식 전환 끝입니다.
el('pick').onclick = () => chooseMode(false); // 선택 상담으로 돌아갑니다.
el('talk').onclick = () => chooseMode(true); // 자유 대화를 엽니다.
function references(container,pages = [],excerpts = []) { // 답변의 출처를 표시합니다.
  const links = make('div','','refs'); // 여러 쪽의 링크를 묶습니다.
  for (const page of pages) { // 사용한 쪽만 연결합니다.
    const link = make('a','설명서 '+page+'쪽 ↗'); // 열릴 페이지를 알려줍니다.
    link.href = el('manual').href + '#page=' + Number(page); // 공식 한국어 설명서로 한정합니다.
    link.target = '_blank'; // 상담 내용은 현재 탭에 남습니다.
    link.rel = 'noopener noreferrer'; // 새 탭과 화면 정보를 공유하지 않습니다.
    links.append(link); // 다른 쪽도 이어서 보여줍니다.
  } // 출처 링크 구성이 끝났습니다.
  if (pages.length) container.append(links); // 빈 영역은 추가하지 않습니다.
  for (const row of excerpts) { // 사용자가 직접 준비한 로컬 설명서만 표시합니다.
    const panel = make('details',''); // 긴 본문은 기본적으로 접어 둡니다.
    panel.append(make('summary','내 설명서 '+row.page+'쪽 펼치기'),make('p',row.text)); // 자료를 외부로 보내지 않습니다.
    container.append(panel); // 출처 아래에 붙입니다.
  } // 로컬 문서 표시 끝입니다.
} // 출처 처리 끝입니다.
const labels = {product:'제품 선택',categories:'문의 분야',goals:'문의 선택',question:'조건 확인',answer:'선택 결과',consult:'상담사 확인 예시',consult_done:'확인 완료',resolved:'해결 확인',end:'상담 종료'}; // 단계별 한글 표기입니다.
function optionButton(label,next,extra = false) { // 선택 항목에 이동할 경로를 연결합니다.
  const b = make('button',label,extra ? 'plain' : ''); // 주요 선택과 보조 버튼을 구분합니다.
  b.onclick = () => go(next); // 누른 선택지만 엔진에 전달합니다.
  el(extra ? 'tools' : 'choices').append(b); // 용도에 맞는 위치에 놓습니다.
} // 버튼 생성 끝입니다.
function renderChoices() { // 검색어와 현재 화면에 맞게 목록을 그립니다.
  const list = el('choices'); // 선택 버튼을 배치할 위치입니다.
  list.replaceChildren(); // 직전 단계의 선택을 지웁니다.
  el('tools').replaceChildren(); // 보조 버튼도 최신화합니다.
  if (ids.length) optionButton('← 이전 단계',ids.slice(0,-1),true); // 바로 앞 단계로 되돌립니다.
  const query = el('search').value.trim().toLowerCase().split(/\s+/).filter(Boolean); // 공백으로 여러 단어를 구분합니다.
  if (query.length && !el('find').hidden) { // 모든 분야를 한꺼번에 검색합니다.
    list.className = 'grid single'; // 긴 제목을 한 열에 배치합니다.
    const device = ids.findLast(id => id.startsWith('PRODUCT:')); // 마지막으로 선택한 제품을 유지합니다.
    const hits = directory.filter(row => query.every(word => (row.label+' '+row.category).toLowerCase().includes(word))); // 단어가 모두 있는 문의를 찾습니다.
    for (const hit of hits) optionButton(hit.category+' · '+hit.label,[device,...hit.ids]); // 새 문의를 해당 분야에서 시작합니다.
    if (!hits.length) list.append(make('p','일치하는 문의가 없어요. 짧은 단어로 검색해 보세요.','muted')); // 검색 복구 안내입니다.
    return; // 기존 분야 목록과 결과를 섞지 않습니다.
  } // 검색 결과 처리 끝입니다.
  list.className = 'grid '+(current.kind === 'categories' || current.kind === 'product' ? current.kind : 'single'); // 현재 단계별 열 수를 고릅니다.
  const secondary = ['OTHER','NEW_DEVICE','CONSULT','END','PRODUCT:OTHER','PREVIOUS']; // 보조 동작은 아래로 배치합니다.
  for (const {id,label} of current.options) optionButton(label,[...ids,id],secondary.includes(id)); // 제공된 선택만 실행할 수 있습니다.
} // 목록 렌더링 끝입니다.
function render(screen,path) { // 선택이 처리된 뒤에만 현재 상태를 갱신합니다.
  current = screen; // 가장 최근의 화면을 기억합니다.
  ids = path; // 뒤로 이동하거나 다시 시작할 경로입니다.
  el('stage').textContent = labels[screen.kind] || '선택 상담'; // 현재 단계를 표시합니다.
  el('title').textContent = screen.title; // 질문이나 결과 제목을 표시합니다.
  el('restart').hidden = !path.length; // 처음 화면에서는 초기화 버튼을 숨깁니다.
  el('trail').textContent = screen.trail.filter(t => !t.endsWith('항목 목록')).slice(-3).join('  ›  '); // 긴 경로에서는 최근 선택만 표시합니다.
  el('hint').textContent = ({product:'모델명은 복합기 앞면에서 확인할 수 있어요. 선택 상담은 API 키 없이 이용할 수 있습니다.',categories:'분야를 고르거나 '+directory.length+'개 문의에서 검색해 보세요.',goals:'전체 '+screen.total+'개 문의 · '+screen.page+'페이지',consult:'연결 여부를 확인하는 예시로 실제 접수는 진행되지 않습니다.'})[screen.kind] || ''; // 상황별 도움말입니다.
  el('find').hidden = !['categories','goals'].includes(screen.kind); // 제품이 확인된 뒤 검색을 엽니다.
  el('search').value = ''; // 새 화면에서는 이전 검색을 비웁니다.
  const note = el('notice'); // 답변과 설명서 위치를 함께 표시합니다.
  note.hidden = !screen.text; // 안내가 없는 질문 단계에서는 숨깁니다.
  note.replaceChildren(); // 이전 답변을 지웁니다.
  if (screen.text) { // 화면에서 제공한 답변만 보여 줍니다.
    const type = {reference:'설명서 위치',summary:'저장된 안내',handoff:'고객 지원 확인'}[screen.type] || '안내'; // 직접 답변과 출처 안내를 구분합니다.
    note.append(make('strong',type),make('p',screen.text)); // 답변 문장을 표시합니다.
    references(note,screen.pages,screen.excerpts); // 해당 쪽을 직접 열 수 있게 합니다.
  } // 답변 처리 끝입니다.
  renderChoices(); // 다음 선택을 그립니다.
} // 화면 표시 끝입니다.
async function go(path) { // 빠른 연속 클릭을 한 번만 처리합니다.
  if (loading) return; // 순서가 뒤집힌 응답을 막습니다.
  loading = true; // 선택 처리 중으로 표시합니다.
  warn(); // 직전 오류를 비웁니다.
  try { // 같은 엔진으로 해당 경로를 재구성합니다.
    render(await request('choice',{ids:path}),path); // 서버 확인 후 이동합니다.
    el('title').focus({preventScroll:true}); // 새 질문을 키보드로도 찾을 수 있게 합니다.
    el('guide').scrollIntoView({block:'nearest'}); // 긴 목록을 눌러도 결과로 돌아옵니다.
    if (el('guide').getBoundingClientRect().top < 0) el('guide').scrollIntoView(); // 화면 위로 벗어난 제목을 보여 줍니다.
  } catch (error) { warn(error.message); } // 오류 시 이전 선택을 보존합니다.
  finally { loading = false; } // 다음 조작을 허용합니다.
} // 선택 처리 끝입니다.
el('restart').onclick = () => go([]); // 기기 선택부터 다시 시작합니다.
el('search').oninput = renderChoices; // 검색은 별도 네트워크 요청이 없습니다.
function providerChanged() { // 공급자에 따라 키가 잘못 전달되지 않게 합니다.
  const own = el('provider').value === 'vllm'; // 자체 운영 모델인지 확인합니다.
  el('key').value = ''; // 다른 서버용 키를 재사용하지 않습니다.
  el('key').required = !own; // 자체 서버에 키가 없는 구성도 지원합니다.
  el('keyName').textContent = own ? 'vLLM 전용 키 (필요한 경우만)' : 'OpenAI API 키'; // 키의 용도를 명시합니다.
  el('model').value = own ? '' : 'gpt-6.1-sol'; // 실험에서 사용한 모델명을 초기값으로 둡니다.
  el('model').required = !own; // 비워 두면 자체 서버의 첫 모델을 선택합니다.
  el('model').placeholder = own ? '비우면 서버의 첫 모델 사용' : '계정에서 사용할 수 있는 모델 이름'; // 접근 권한에 맞게 바꿀 수 있습니다.
  el('privacy').textContent = (own ? '직접 설정한 vLLM 서버' : 'OpenAI')+'에 연결해 모델 목록을 확인합니다. 질문을 보내면 기기 정보, 질문, 최근 대화 최대 3쌍, 검색한 안내'+(manual ? '와 관련 설명서 일부' : '')+'가 전달될 수 있으며 비용이 발생할 수 있습니다. 개인정보는 입력하지 마세요. 키는 로컬 앱 메모리에만 보관하며 연결 해제 또는 30분 미사용 시 삭제합니다.'; // 전송 범위를 먼저 알립니다.
} // 모델 설정 안내 끝입니다.
el('provider').onchange = providerChanged; // 공급자가 바뀌면 입력값을 정리합니다.
function resetChat() { // 다음 질문부터 과거 이력을 제외합니다.
  el('messages').replaceChildren(); // 현재 화면의 대화를 비웁니다.
  el('question').value = ''; // 이전 질문의 초안도 지웁니다.
} // 대화 초기화 끝입니다.
function setSession(id,model) { // 화면에 연결 상태만 노출합니다.
  token = id; // 탭 메모리에만 연결 번호를 둡니다.
  el('connect').hidden = Boolean(token); // 연결 중에는 키를 다시 받지 않습니다.
  el('disconnect').hidden = el('conversation').hidden = !token; // 연결된 뒤에만 질문을 허용합니다.
  el('status').textContent = token ? model+' · 연결됨' : '모델 연결 전'; // 실제 모델 이름을 표시합니다.
  resetChat(); // 다른 연결의 대화와 섞지 않습니다.
} // 연결 상태 표시 끝입니다.
function action(form,working,run) { // 한 요청에 한 번만 버튼을 처리합니다.
  el(form).onsubmit = async event => { // 기본 폼 제출을 가로챕니다.
    event.preventDefault(); // 키와 질문을 주소에 넣지 않습니다.
    const button = el(form).querySelector('button'); // 현재 폼의 실행 버튼입니다.
    if (button.disabled) return; // 중복 전송을 막습니다.
    const previous = button.textContent; // 완료 후 원래 문구를 되돌립니다.
    const controls = [...el(form).elements,el('disconnect'),el('device'),el('clear')]; // 처리 중 변경할 수 없는 조건입니다.
    controls.forEach(c => c.disabled = true); // 진행 중인 연결 정보를 고정합니다.
    button.textContent = working; // 대기 상태를 표시합니다.
    warn(); // 이전 오류를 비웁니다.
    try { await run(); } catch (error) { warn(error.message); } // 실패해도 다음 시도를 허용합니다.
    finally { controls.forEach(c => c.disabled = false); button.textContent = previous; } // 입력을 복구합니다.
  }; // 이벤트 등록 끝입니다.
} // 공통 폼 처리 끝입니다.
action('connect','모델 목록 확인 중…',async () => { // 모델 목록을 확인하며 답변은 생성하지 않습니다.
  const key = el('key').value.trim(); // 앞뒤 공백을 제거합니다.
  el('key').value = ''; // 입력한 키를 화면에서 즉시 지웁니다.
  const data = await request('connect',{provider:el('provider').value,model:el('model').value.trim(),key}); // 선택한 대상에 연결합니다.
  setSession(data.token,data.model); // 연결 성공 시에만 대화창을 엽니다.
}); // 연결 동작 끝입니다.
el('disconnect').onclick = async () => { // 연결을 명시적으로 폐기합니다.
  try { await request('disconnect',{}); setSession('',''); warn(); } catch (error) { warn(error.message); } // 실패하면 재시도할 수 있게 합니다.
}; // 연결 종료 끝입니다.
el('clear').onclick = el('device').onchange = resetChat; // 다른 기기의 이전 조건을 재사용하지 않습니다.
action('ask','근거를 확인하는 중…',async () => { // 사용자가 전송한 질문만 처리합니다.
  const question = el('question').value.trim(); // 원문을 화면 표시용으로 보관합니다.
  const log = el('messages'); // 해당 탭의 대화창을 찾습니다.
  const data = await request('ask',{question,device:el('device').value,reset:!log.childElementCount}); // 첫 질문은 새 이력으로 처리합니다.
  const reply = make('div','','bubble'); // 답변을 담을 상자입니다.
  reply.append(make('strong','복합기 케어'),make('p',data.answer)); // 응답은 텍스트로만 표시합니다.
  references(reply,data.pages,data.excerpts); // 근거가 있는 경우 쪽수를 표시합니다.
  log.append(make('div',question,'bubble mine'),reply); // 질문과 답변을 묶어 추가합니다.
  el('question').value = ''; // 성공한 질문만 입력창에서 지웁니다.
  reply.scrollIntoView({block:'nearest'}); // 최신 답변을 보여 줍니다.
}); // 질문 처리 끝입니다.
request('start').then(data => { // 로컬 앱 접속 시 외부 모델은 부르지 않습니다.
  directory = data.directory; // 검색에 사용할 목록만 보관합니다.
  manual = data.manual; // 추가 자료가 전송될 가능성을 명시합니다.
  if (data.vllm) { el('vllm').disabled = false; el('vllm').textContent = '자체 호스팅 · vLLM'; } // 설정한 경우에만 활성화합니다.
  providerChanged(); // 첫 연결 전에 전송 범위를 안내합니다.
  render(data.screen,[]); // 초기 제품 목록을 표시합니다.
}).catch(error => warn(error.message)); // 서버가 꺼져 있으면 재실행을 안내합니다.
