// #@title 복합기 케어 · 선택 상담과 매뉴얼 제공
// #@markdown 제품과 증상을 선택하면 원본 분기와 저장 답변, 해당 쪽의 그림을 보여 줍니다.
'use strict'; // 전역 변수의 우발적 변경을 막아요.
const fs = require('node:fs'); // 승인된 파일과 호출 한도 기록만 열어요.
const path = require('node:path'); // 고객 파일과 내부 자료 경로를 나눠요.
const http = require('node:http'); // 같은 주소로 웹 화면과 상담 API를 제공해요.
const crypto = require('node:crypto'); // 세션 쿠키와 승인 파일 지문을 만들어요.

const MANUAL = '/manual/epson_l6490_l6460_ko_NPD6592-03.pdf'; // 기존처럼 인용 쪽을 바로 펼치는 주소예요.
const SESSION_TTL = 60 * 60 * 1000; // 한 시간 동안 추가 활동이 없으면 앱의 세션을 만료해요.
const MAX_BROWSERS = 1024; // 미사용 세션이 메모리에 무한 쌓이지 않게 해요.
const issue = (status, message) => Object.assign(new Error(message), { status }); // 안전한 고객용 오류만 HTTP로 보내요.

const STATIC = new Map([ // 화면에서 요청하는 공개 파일만 제공합니다.
  ['/styles_v2.css', ['styles_v2.css', 'text/css; charset=utf-8']], // 기본 화면의 스타일입니다.
  ['/pretendard-variable-v1.3.9.woff2', ['pretendard-variable-v1.3.9.woff2', 'font/woff2']], // 로컬 글꼴을 사용합니다.
  ['/pretendard-OFL-v1.3.9.txt', ['pretendard-OFL-v1.3.9.txt', 'text/plain; charset=utf-8']], // 글꼴의 배포 조건입니다.
]); // 목록에 없는 경로는 제공하지 않습니다.
function choiceView(engine, display) { // 해당 고객에게 현재 화면에서 필요한 내용만 전달해요.
  const screen = engine.getScreen(); // 후속 화면은 항상 원형 엔진에서 받아요.
  const answer = screen.answer || {}; // 질문 전용 화면에는 본문이 없을 수 있어요.
  return { id: screen.id, kind: screen.kind, title: screen.title, options: screen.options.map(({ id, label }) => ({ id, label })), answer: display.clean(answer.text || ''), pages: answer.source_pages || [], visuals: answer.visual_pages || [] }; // 진단 상태·평가 기록은 반환하지 않아요.
} // 저장답변과 실제 선택지를 기존 방식 그대로 유지해요.

async function bodyOf(request, keys) { // 공개 요청의 필드 집합과 크기를 제한해요.
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] || '')) throw issue(415, 'JSON으로 다시 요청해 주세요.'); // 브라우저 폼을 통한 외부 요청을 받지 않아요.
  let size = 0; // 들어온 바이트를 합산해요.
  const chunks = []; // 한글 문자가 청크 경계에서 깨지지 않게 해요.
  for await (const chunk of request) { // 요청을 끝까지 읽을 때 크기를 제한해요.
    size += chunk.length; // 입력 범위는 합계로 확인해요.
    if (size > 8192) throw issue(413, '입력이 너무 길어요.'); // 큰 요청은 모델 전 단계에서 거절해요.
    chunks.push(chunk); // 아직 해석하지 않은 바이트를 보관해요.
  } // 읽은 몸체를 한 번만 파싱해요.
  let value; // 올바른 JSON 객체만 아래로 넘겨요.
  try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw issue(400, '요청 내용을 읽을 수 없어요.'); } // JSON 형식 오류를 숨기지 않아요.
  if (!value || Array.isArray(value) || typeof value !== 'object' || Object.keys(value).length !== keys.length || !keys.every((key) => Object.hasOwn(value, key))) throw issue(422, '필수 항목을 확인해 주세요.'); // 이력, 시스템 지시, 임의 추가 필드를 받지 않아요.
  return value; // 현재 고객에게 허용한 값만 반환해요.
} // 요청 형식을 엔진 계약에 맞춰요.

function createWebV2(settings = {}) { // v4가 이어받을 선택 상담 서버입니다.
  const choice = { // 원본 엔진과 자료를 묶습니다.
    SourceChoiceService: require('./engine_v17.cjs').SourceChoiceService, // 기종과 증상에 따라 가능한 선택을 계산합니다.
    catalog: require('./catalog.cjs').catalog, // 333개 문의를 읽습니다.
    display: require('./display_v1.cjs'), // 내부 부호를 고객용 문장으로 정리합니다.
  }; // 원본 선택 모듈 연결을 마칩니다.
  const browsers = new Map(); // 각 브라우저의 선택형·자유형 세션을 별도로 관리해요.
  function browser(request, response, allowCreate = false) { // 쿠키로 해당 브라우저의 상태만 찾아요.
    const now = Date.now(); // 서비스가 스스로 생성·만료 시간을 관리해요.
    for (const [key, item] of browsers) if (!item.busy && now - item.touched > SESSION_TTL) browsers.delete(key); // 오래된 세션을 정리해요.
    const key = /(?:^|;\s*)printer_session=([a-f0-9]{64})(?:;|$)/.exec(request.headers.cookie || '')?.[1]; // 다른 포맷의 임의 토큰을 선택하지 않아요.
    let entry = browsers.get(key); // 서버가 발급한 토큰만 사용할 수 있어요.
    if (!entry && allowCreate) { // 새 상담 시작에만 세션을 발급해요.
      if (browsers.size >= MAX_BROWSERS) throw issue(503, '현재 이용자가 많아요. 잠시 뒤 다시 시도해 주세요.'); // 앱의 상태 저장량을 제한해요.
      const generated = crypto.randomBytes(32).toString('hex'); // 256비트 브라우저 토큰을 만들어요.
      entry = { touched: now, choice: null, free: null, busy: false }; // 두 상담의 상태를 독립적으로 시작해요.
      browsers.set(generated, entry); // 고객 쿠키에는 실제 추론 서비스의 세션 번호를 넣지 않아요.
      const secure = settings.MFP_PUBLIC_ORIGIN?.startsWith('https://') ? '; Secure' : ''; // HTTPS 공개 시 쿠키는 HTTPS로만 전달해요.
      response.setHeader('Set-Cookie', 'printer_session=' + generated + '; Path=/; HttpOnly; SameSite=Strict' + secure); // 화면 스크립트가 세션 키를 읽지 않고 서버 타이머가 만료를 관리해요.
    } // 기존 고객 요청은 새로운 세션으로 조용히 바꾸지 않아요.
    if (!entry) throw issue(409, '상담이 만료됐어요. 새 상담을 시작해 주세요.'); // 브라우저에서 명시적으로 다시 시작할 수 있어요.
    entry.touched = now; // 관측한 활동 시간을 갱신해요.
    return entry; // 요청을 보낸 고객의 상태만 사용해요.
  } // 서버의 선택·자유형 경계를 유지해요.

  function send(response, status, value) { // 고객 문장과 안전한 상태만 JSON으로 응답해요.
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); // 상담 응답을 브라우저 공유 캐시에 두지 않아요.
    response.end(JSON.stringify(value)); // 고객 문장은 화면에서 텍스트로 표시해요.
  } // 디버그 응답을 공개하지 않아요.

  function sendFile(request, response, filename, mime) { // 승인된 웹 자산·PDF를 같은 사이트에서 제공해요.
    const total = fs.statSync(filename).size; // PDF 뷰어가 쪽으로 이동하면서 필요한 바이트만 읽을 수 있게 해요.
    let range; // 일반 파일은 전체를 제공해요.
    if (request.headers.range && mime === 'application/pdf') { // PDF 뷰어의 단일 바이트 범위만 지원해요.
      const match = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range); // 문서의 허용 범위만 읽어요.
      if (!match || Number(match[1]) >= total || (match[2] && Number(match[2]) < Number(match[1]))) throw issue(416, '지원하지 않는 문서 범위예요.'); // 잘못된 바이트 범위를 거절해요.
      range = { start: Number(match[1]), end: match[2] ? Math.min(Number(match[2]), total - 1) : total - 1 }; // 최종 바이트를 파일 크기 안으로 제한해요.
    } // 요청자가 임의 파일명을 지정하는 경로는 없어요.
    response.writeHead(range ? 206 : 200, { 'Content-Type': mime, 'Content-Length': range ? range.end - range.start + 1 : total, ...(range ? { 'Content-Range': 'bytes ' + range.start + '-' + range.end + '/' + total } : {}), ...(mime === 'application/pdf' ? { 'Accept-Ranges': 'bytes' } : {}), 'Cache-Control': mime.startsWith('text/html') ? 'no-cache' : 'public, max-age=3600' }); // 미디어와 사용 중인 HTML의 캐시 정책을 나눠요.
    if (request.method === 'HEAD') return response.end(); // 크기 조회는 파일을 읽어 보내지 않아요.
    fs.createReadStream(filename, range).on('error', () => response.destroy()).pipe(response); // 파일을 한꺼번에 메모리에 올리지 않아요.
  } // 정적 파일 전송이 오류로 멈추면 연결도 종료해요.

  return http.createServer(async (request, response) => { // 하나의 앱 주소에서 두 상담을 제공해요.
    response.setHeader('X-Content-Type-Options', 'nosniff'); // 고객이 제공한 답변을 스크립트로 해석하지 않아요.
    response.setHeader('Referrer-Policy', 'no-referrer'); // 상담 페이지 위치가 외부 링크에 전달되지 않아요.
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"); // UI가 의도한 자산만 적재해요.
    try { // 기술 오류와 준비 미완료를 구분해요.
      const route = new URL(request.url, 'http://localhost').pathname; // 허용하는 경로만 비교해요.
      const read = request.method === 'GET' || request.method === 'HEAD'; // 정적 자산은 읽기만 가능해요.
      if (read && STATIC.has(route)) { const [name, mime] = STATIC.get(route); return sendFile(request, response, path.join(__dirname, '..', 'public', name), mime); } // 앱의 네 파일만 제공해요.
      if (read && route === '/favicon.ico') { response.writeHead(204); return response.end(); } // 탭의 아이콘 확인은 상담 요청과 분리해요.
      if (read && (route === MANUAL || /^\/assets\/page_\d{3}\.jpg$/.test(route))) { // 원문과 안내 그림만 허용합니다.
        const filename = path.join(__dirname, '..', route); // 저장소에 포함한 매뉴얼 경로를 찾습니다.
        if (fs.existsSync(filename)) return sendFile(request, response, filename, route === MANUAL ? 'application/pdf' : 'image/jpeg'); // PDF 부분 읽기를 지원합니다.
      } // 누락된 파일은 아래에서 404로 안내합니다.
      if (request.method !== 'POST') throw issue(404, '해당 화면을 찾을 수 없어요.'); // 원형 상담 기록이나 실험 API는 제공하지 않아요.
      const origin = settings.MFP_PUBLIC_ORIGIN || 'http://' + request.headers.host; // HTTPS 배포 주소는 명시적으로 정해요.
      if (request.headers.origin && request.headers.origin !== origin) throw issue(403, '이 사이트에서 다시 시도해 주세요.'); // 외부 사이트의 일방적인 상담 실행을 막아요.
      if (route === '/api/choice/start') { // 선택형은 언제든 고정 답변으로 새로 시작해요.
        await bodyOf(request, []); // 환경값을 우회해서 받지 않아요.
        const entry = browser(request, response, true); // 이 브라우저의 선택형 상태만 교체해요.
        entry.choice = new choice.SourceChoiceService(choice.catalog, { sessionId: crypto.randomUUID() }); // 실제 기존 엔진의 첫 화면이에요.
        return send(response, 200, choiceView(entry.choice, choice.display)); // 이 요청은 생성 모델을 부르지 않아요.
      } // 선택형에 자유형 이력을 자동으로 옮기지 않아요.
      if (route === '/api/choice/choose') { // 현재 화면에서 실제 제공한 선택값만 처리해요.
        const payload = await bodyOf(request, ['screen_id', 'choice_id']); // 두 공개 식별자만 받아요.
        const entry = browser(request, response); // 다른 고객의 엔진을 요청할 수 없어요.
        if (!entry.choice || typeof payload.choice_id !== 'string' || typeof payload.screen_id !== 'string') throw issue(409, '새 선택 상담을 시작해 주세요.'); // 세션이나 값이 없으면 다시 선택하도록 해요.
        try { entry.choice.choose(payload.choice_id, payload.screen_id); } catch (error) { if (['stale_screen', 'choice_not_provided'].includes(error.message)) throw issue(409, '화면이 바뀌었어요. 새 상담을 시작해 주세요.'); throw error; } // 이전 화면의 값은 답변으로 이어지지 않아요.
        return send(response, 200, choiceView(entry.choice, choice.display)); // 최신 화면과 출처만 반환해요.
      } // 저장답변의 본문이나 승인조건은 수정하지 않아요.
      throw issue(404, '해당 기능을 찾을 수 없어요.'); // API 허용 목록을 벗어난 경로를 제공하지 않아요.
    } catch (error) { // 예외 전문은 고객 화면이나 브라우저 로그로 보내지 않아요.
      if (!response.headersSent) send(response, error.status || 503, { error: error.status ? error.message : '일시적인 연결 문제가 생겼어요. 잠시 뒤 다시 시도해 주세요.' }); // 공개 오류에 내부 주소나 키가 포함되지 않아요.
      else response.destroy(); // 이미 파일을 전송 중이었다면 안전하게 연결을 끝내요.
    } // 정적 자산과 상담 API의 응답을 분리해요.
  }); // 분리된 고객 상태를 가진 하나의 서버를 반환해요.
} // 원형 선택 엔진과 자유형 HTTP 연결을 합치는 경계예요.
module.exports = { createWebV2 }; // v4에서 같은 선택 화면과 분기를 사용합니다.
