// #@title 자유 대화 연결 상태를 자동 표시하는 상담 웹앱 v4
// #@markdown 운영자가 연 공용 10회를 유지하고 모델별 사용 가능 상태와 중단 이유를 보여줘요.
'use strict'; // 실수로 전역 상태를 바꾸지 않게 해요.
const fs = require('node:fs'); // 승인된 화면 파일만 읽어요.
const path = require('node:path'); // 공개 파일의 로컬 위치를 계산해요.
const { randomBytes } = require('node:crypto'); // 브라우저별 세션 키를 발급해요.
const { createWebV2 } = require('./src/selection.cjs'); // 최신 선택 상담과 UI 자산을 재사용해요.
const { openQuota, problem } = require('./src/quota_v1.cjs'); // 기존 회차와 사용 이력을 그대로 이어받아요.

const MODELS = { sol: 'openai', qwen: 'vllm' }; // 지정된 두 답변 모델만 연결해요.
const REASONS = new Set(['search_unavailable', 'sol_not_configured', 'sol_budget', 'qwen_unavailable', 'qwen_model_mismatch', 'qwen_disabled', 'models_paused']); // 내부 오류·키·주소 대신 공개 가능한 이유만 사용해요.
const NO_MODELS = { sol: false, qwen: false }; // 두 모델의 공통 미사용 상태예요.
const ENV_FIELDS = ['product_model', 'client_device', 'os_family', 'os_version', 'connection_method']; // 기본 환경 네 묶음의 실제 필드예요.
const CONNECTIONS = new Set(['router_wifi', 'usb', 'ethernet', 'wifi_direct', 'not_connected', 'not_applicable']); // 화면 선택과 같은 연결값을 확인해요.
const SESSION_TTL = 60 * 60 * 1000; // 한 시간 활동이 없는 연결을 정리해요.
const MAX_SESSIONS = 1024; // 대기 중인 브라우저 세션이 계속 쌓이지 않게 해요.
const FILES = new Map([ // 상담 앱에서 읽을 새 화면 파일만 고정해요.
  ['/', ['index_v4.html', 'text/html; charset=utf-8']], // 선택 상담과 자유 대화를 보여줘요.
  ['/app_v4.js', ['app_v4.js', 'text/javascript; charset=utf-8']], // 공용 질문과 자동 갱신을 연결해요.
  ['/styles_v4.css', ['styles_v4.css', 'text/css; charset=utf-8']], // 모델별 중단 이유를 모델명 옆에 정리해요.
]); // 기존 스타일과 매뉴얼은 v2 서버가 제공해요.

function send(response, status, value) { // 상담 결과와 공개 상태를 JSON으로 전달해요.
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); // 방문자에게 전송된 답변을 공유 캐시에 남기지 않아요.
  response.end(JSON.stringify(value)); // 브라우저는 텍스트 응답으로 처리해요.
} // 내부 연결 정보는 직접 반환하지 않아요.

async function bodyOf(request, fields) { // 공개 계약의 입력만 확인해요.
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] || '')) throw problem(415, '요청 형식을 확인해 주세요.'); // 외부 HTML 양식으로 실행하지 않아요.
  const chunks = []; // 한글 본문의 바이트 경계를 보존해요.
  let size = 0; // 허용할 본문의 크기를 제한해요.
  for await (const chunk of request) { // 전체 JSON을 조립하기 전 크기를 확인해요.
    size += chunk.length; // 요청이 나뉘어 와도 합산해요.
    if (size > 8192) throw problem(413, '입력이 너무 길어요.'); // 대용량 본문을 거절해요.
    chunks.push(chunk); // 현재 청크를 저장해요.
  } // 요청을 한 번만 읽어요.
  let data; // 파싱된 데이터에서 정확한 필드만 허용해요.
  try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw problem(400, '요청 내용을 읽을 수 없어요.'); } // JSON 형식 오류를 구분해요.
  if (!data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).length !== fields.length || !fields.every((key) => Object.hasOwn(data, key))) throw problem(422, '필수 항목을 확인해 주세요.'); // 임의 이력·세션 ID·추가 설정을 받지 않아요.
  return data; // 확인한 요청을 공개 처리기로 넘겨요.
} // 사용 횟수는 본문 검증을 통과한 질문만 기록해요.

function environmentOf(data) { // 기존 자유 대화와 같은 네 환경 묶음을 유지해요.
  const env = data.environment; // 고객이 확인한 값만 모델 연결에 사용해요.
  if (typeof data.model !== 'string' || !Object.hasOwn(MODELS, data.model) || !env || typeof env !== 'object' || Array.isArray(env)) throw problem(422, '기기 정보와 답변 모델을 확인해 주세요.'); // 공개 모델과 환경의 형태를 검사해요.
  const validFields = Object.keys(env).length === ENV_FIELDS.length && ENV_FIELDS.every((key) => typeof env[key] === 'string' && env[key].length > 0 && env[key].length <= 80 && env[key].trim() === env[key]); // 원래 필드의 타입과 길이를 유지해요.
  if (!validFields || !['L6490', 'L6460'].includes(env.product_model) || !CONNECTIONS.has(env.connection_method) || ((env.os_family === 'not_applicable') !== (env.os_version === 'not_applicable'))) throw problem(422, '기기 정보와 답변 모델을 확인해 주세요.'); // 화면의 기기·연결·OS 관계를 확인해요.
  return env; // 승인한 값만 내부 연결에 넣어요.
} // 새 비밀번호나 초대 코드를 추가하지 않아요.

function createWebV4(settings = process.env) { // 실제 모델 주소와 공용 장부는 서버가 결정해요.
  const full = settings.MFP_MODE === 'full'; // 완전 구현 모드만 로컬 백엔드에 연결합니다.
  const stopped = !full; // 기본 모드에서 외부 호출을 막습니다. // 운영자가 실제 종료를 확인하고 실행한 경우예요.
  const qwenDisabled = settings.MFP_QWEN_DISABLED === 'true'; // 운영 승인에 따라 27B만 따로 중지할 수 있어요.
  const backend = !stopped && settings.MFP_FREE_BACKEND_URL ? new URL(settings.MFP_FREE_BACKEND_URL) : null; // 정지 운영에서는 내부 연결을 시도하지 않아요.
  const gatewayKey = settings.MFP_GATEWAY_KEY || ''; // 기존 내부 API 인증을 계속 사용해요.
  if (backend && (backend.protocol !== 'http:' || backend.hostname !== '127.0.0.1' || backend.username || backend.password || backend.pathname !== '/' || backend.search || backend.hash || gatewayKey.length < 24)) throw new Error('invalid_private_free_backend'); // 잘못 설정된 주소나 내부 인증으로 모델을 열지 않아요.
  const assets = new Map([...FILES].map(([route, [file, mime]]) => [route, [fs.readFileSync(path.join(__dirname, 'public', file)), mime]])); // 제공할 파일을 시작 시점에 확인해요.
  const app = createWebV2({ ...settings, MFP_FREE_BACKEND_URL: '' }); // 이전 자유 대화 API는 비활성화하고 선택 기능을 유지해요.
  const [existing] = app.listeners('request'); // 관련 없는 요청은 기존 앱으로 연결해요.
  app.removeListener('request', existing); // 하나의 요청을 두 번 처리하지 않아요.
  const quota = openQuota({ MFP_V3_QUOTA_DB: ':memory:' }); // 실행 중에만 질문 횟수를 관리합니다.
  quota.reopen(); // 이번 실행에서 두 모델이 열 번을 공유합니다.
  const manualReady = fs.existsSync(path.join(__dirname, 'manual', 'epson_l6490_l6460_ko_NPD6592-03.pdf')); // 설명서 포함 여부입니다. // 재접속과 재시작에도 같은 서버 장부를 열어요.
  const browsers = new Map(); // 무작위 브라우저 키에 자유 세션을 대응해요.
  let inFlight = 0; // 기존의 동시 생성 요청 상한을 적용해요.
  const paused = { models: NO_MODELS, modelReasons: stopped ? { sol: 'shared_search_stopped', qwen: 'qwen_stopped' } : { sol: 'backend_not_configured', qwen: qwenDisabled ? 'qwen_disabled' : 'backend_not_configured' } }; // 공용 서비스 종료와 27B만 중지한 경우를 구분해요.
  let health = { snapshot: paused, time: -Infinity, request: null }; // 같은 상태 확인을 잠시 재사용해요.

  async function upstream(route, payload, timeout = 300000) { // 백엔드에 정해진 경로와 필드만 보내요.
    const headers = { 'X-MFP-Gateway-Key': gatewayKey }; // 내부 키는 응답에도 기록하지 않아요.
    if (payload !== undefined) headers['Content-Type'] = 'application/json'; // 준비 상태 조회에는 본문이 없어요.
    const response = await fetch(new URL(route, backend), { method: payload === undefined ? 'GET' : 'POST', headers, body: payload === undefined ? undefined : JSON.stringify(payload), redirect: 'error', signal: AbortSignal.timeout(timeout) }); // 다른 주소로 따라가거나 질문을 자동 재호출하지 않아요.
    return { ok: response.ok, status: response.status, body: await response.json() }; // 내부 요청 결과를 확인한 뒤 고객에게 필요한 값만 골라요.
  } // 외부 방문자의 질문은 장부 예약을 거친 뒤에만 이 함수에 들어와요.

  async function availability() { // 기존 연결의 준비 상태만 읽고 답변은 생성하지 않아요.
    if (!backend || Date.now() - health.time < 4000) return health.snapshot; // 불필요한 상태 호출을 줄여요.
    if (!health.request) { // 동시에 들어온 상태 확인에서 요청 하나를 공유해요.
      health.request = (async () => { // 백엔드가 연결되지 않은 경우를 분리해요.
        const models = { ...NO_MODELS }; // 준비를 확인한 모델만 켜요.
        const modelReasons = { sol: 'backend_unreachable', qwen: qwenDisabled ? 'qwen_disabled' : 'backend_unreachable' }; // 27B를 명시적으로 중지한 상태를 준비 조회로 바꾸지 않아요.
        try { // 내부 서비스는 두 모델의 준비 여부를 제공해요.
          const result = await upstream('/api/status', undefined, 3500); // 모델의 실제 연결 상태를 가져와요.
          for (const [model, provider] of Object.entries(MODELS)) { // 실제 모델별 상태를 그대로 연결해요.
            if (model === 'qwen' && qwenDisabled) continue; // 준비 응답이 오더라도 중지한 모델은 열지 않아요.
            const detail = result.ok ? result.body?.free?.[provider] : null; // 상태 응답에 해당 모델이 없으면 준비로 표시하지 않아요.
            if (detail && typeof detail.ready === 'boolean') { // 정상 상태 계약만 반영해요.
              models[model] = detail.ready; // 브라우저는 이 값이 참일 때만 시작할 수 있어요.
              modelReasons[model] = detail.ready ? null : REASONS.has(detail.reason) ? detail.reason : 'model_not_ready'; // 내부 응답 전문은 감춰요.
            } // 모델별 이유가 없는 이전 백엔드도 같은 공개 계약을 사용해요.
          } // 두 모델의 사유를 서로 대체하지 않아요.
        } catch { /* 준비를 확인하지 못하면 미연결 상태를 유지해요. */ } // 연결 실패 때 선택 상담으로 안내해요.
        const snapshot = { models, modelReasons }; // 공개 불리언과 이유 코드만 남겨요.
        health = { snapshot, time: Date.now(), request: null }; // 확인 결과를 짧은 시간 공유해요.
        return snapshot; // 브라우저가 이 정보로 화면 표시를 갱신해요.
      })(); // 바로 실행한 Promise를 기다리는 요청과 공유해요.
    } // 방문자마다 같은 내부 상태를 별도로 계산하지 않아요.
    return health.request; // 첫 검사 응답을 기다려요.
  } // 상태 조회는 질문 수를 차감하지 않아요.

  function release(id) { // 앱 연결을 끊은 뒤 내부 세션도 정리해요.
    if (backend && id) void upstream('/api/free/sessions/' + id + '/close', {}, 10000).catch(() => {}); // 연결 실패가 사용 한도나 최종 답변을 변경하지 않아요.
  } // 백엔드 응답 없이도 잠긴 회차는 열리지 않아요.

  function cleanSessions(state) { // 마감 회차와 미사용 세션을 정리해요.
    const now = Date.now(); // 활동하지 않은 시간을 계산해요.
    for (const [key, entry] of browsers) { // 곧 답할 세션은 완료까지 기다려요.
      const stale = !state.open || entry.round !== state.round || now - entry.touched > SESSION_TTL; // 마감과 재개가 이전 연결을 다시 쓰지 않게 해요.
      if (stale && !entry.busy) { // 이미 보낸 질문을 중간에 끊지 않아요.
        browsers.delete(key); // 서버가 추가 질문을 받을 수 없게 세션을 제거해요.
        release(entry.id); // 내부 모델 대화도 종료해요.
      } // 답변 작성 중인 세션은 finally에서 정리해요.
    } // 종료 후에도 최신 회차의 수량은 장부에 남아요.
  } // 선택형 세션은 이 목록에 없어요.

  async function status(response) { // 첫 화면에서 공용 상태와 모델 연결만 알려줘요.
    const before = quota.status(); // 종료됐으면 불필요한 모델 서버 연결을 건너뛰어요.
    const closed = { models: NO_MODELS, modelReasons: { sol: 'quota_closed', qwen: 'quota_closed' } }; // 공용 마감은 모델 자체 오류와 달라요.
    const available = before.open ? await availability() : closed; // 준비 여부를 보여주되 새 질문은 보내지 않아요.
    const state = quota.status(); // 상태를 읽는 동안 마지막 자리가 사용됐을 수 있어요.
    cleanSessions(state); // 운영자가 닫았거나 새 회차를 열었을 때 기존 세션을 정리해요.
    return send(response, 200, { mode: full ? 'full' : 'basic', manualReady, choice: true, quota: state, ...(state.open ? available : closed) }); // 상태가 마감되면 추가 연결을 막았음을 표시해요.
  } // 모델의 미연결과 전체 회차 종료를 따로 표시할 수 있어요.

  async function start(request, response, cookie) { // 비밀번호 없이 현재 모델에 연결해요.
    const state = quota.requireOpen(); // 마감 후에는 모델 준비 확인도 시작하지 않아요.
    const data = await bodyOf(request, ['model', 'environment']); // 공개 환경값과 답변 모델만 받습니다.
    const environment = environmentOf(data); // 선택한 기기 정보를 확인해요.
    if (!(await availability()).models[data.model]) throw problem(503, '이 모델을 지금 사용할 수 없어요. 화면에서 연결 상태를 확인해 주세요.', 'model_unavailable'); // 실제 백엔드가 없으면 연결됐다고 표시하지 않아요.
    cleanSessions(quota.requireOpen(state.round)); // 기다리던 중 종료됐으면 새 세션을 열지 않아요.
    const entry = browsers.get(cookie); // 비동기 확인 뒤 해당 브라우저의 최신 연결을 확인해요.
    if (entry?.busy) throw problem(409, '현재 답변이 끝날 때까지 기다려 주세요.'); // 다른 처리가 연결을 덮어쓰지 않게 해요.
    if (!entry && browsers.size >= MAX_SESSIONS) throw problem(503, '현재 이용자가 많아요. 잠시 뒤 다시 시도해 주세요.'); // 대기 세션에 상한을 둬요.
    const key = entry ? cookie : randomBytes(32).toString('hex'); // 내부 모델 세션 ID를 쿠키에 쓰지 않아요.
    const connecting = { id: null, model: data.model, round: state.round, turn: 0, busy: true, touched: Date.now() }; // 연결한 모델과 회차를 브라우저별로 유지해요.
    browsers.set(key, connecting); // 가용 상태 확인 뒤 동기적으로 등록해요.
    release(entry?.id); // 같은 브라우저의 이전 대화를 정리해요.
    try { // 기존 모델 API로 새 대화만 만들어요.
      const result = await upstream('/api/free/sessions', { backend: MODELS[data.model], environment }, 10000); // 연결에는 질문을 전송하지 않아요.
      const { backend: provider, session_id: id } = result.body || {}; // 기존 세션의 공개 반환 계약을 확인해요.
      if (!result.ok || provider !== MODELS[data.model] || !/^local_[a-f0-9]{32}$/.test(id || '')) throw problem(503, '자유 대화를 시작하지 못했어요.'); // 잘못된 응답을 실제 연결로 등록하지 않아요.
      connecting.id = id; // 마감 검사에서 걸리더라도 생성된 연결을 정리할 수 있어요.
      const current = quota.requireOpen(state.round); // 경합으로 마감된 연결을 고객에게 열어주지 않아요.
      const secure = settings.MFP_PUBLIC_ORIGIN?.startsWith('https://') ? '; Secure' : ''; // 공개 주소의 쿠키는 HTTPS에서만 보냅니다.
      response.setHeader('Set-Cookie', 'mfp_v3_session=' + key + '; Path=/api/free; HttpOnly; SameSite=Strict' + secure); // 브라우저별 연결을 분리해요.
      return send(response, 200, { model: data.model, environment, quota: current }); // 연결만 하면 잔여 질문 수는 그대로예요.
    } catch (error) { // 실패한 연결만 정리해요.
      browsers.delete(key); // 동작하지 않는 세션을 남기지 않아요.
      release(connecting.id); // 마감 직전에 발급된 모델 세션도 닫아요.
      throw error; // 공용 장부 상태를 함께 응답해요.
    } finally { connecting.busy = false; } // 성공한 세션이 이후 질문을 받을 수 있게 풀어요.
  } // 환경 선택과 실제 질문에는 다른 공개 경로를 써요.

  async function message(request, response, cookie) { // 검증한 한 질문만 현재 모델에 넘겨요.
    quota.requireOpen(); // 기존 세션을 가진 다른 브라우저도 공용 마감의 적용을 받아요.
    const data = await bodyOf(request, ['message']); // 브라우저가 임의 턴이나 다른 사람의 세션을 제출하지 않아요.
    const question = typeof data.message === 'string' ? data.message.trim() : ''; // 입력한 질문만 읽어요.
    if (!question || question.length > 1500) throw problem(422, '질문을 1~1,500자로 입력해 주세요.'); // 유효하지 않은 질문은 차감하지 않아요.
    const state = quota.requireOpen(); // 본문을 읽는 사이 사용된 마지막 자리도 반영해요.
    cleanSessions(state); // 이전 회차의 대화가 새 회차에 이어지지 않아요.
    const entry = browsers.get(cookie); // 서버가 발급한 현재 브라우저의 상태만 찾아요.
    if (!entry?.id || !backend) throw problem(409, '먼저 기기 정보를 확인하고 자유 대화를 시작해 주세요.', 'session_required'); // 새 회차에서는 새 연결이 필요해요.
    if (!(await availability()).models[entry.model]) throw problem(503, '현재 연결한 모델을 사용할 수 없어요.', 'model_unavailable'); // 중단을 이미 확인한 모델은 질문 수를 쓰지 않아요.
    if (browsers.get(cookie) !== entry) throw problem(409, '새 상담으로 연결해 주세요.', 'session_required'); // 확인 도중 교체한 상담은 이용하지 않아요.
    if (entry.busy || inFlight >= 2) throw problem(429, '현재 답변을 준비 중이에요. 잠시 뒤 다시 시도해 주세요.'); // 모델 요청의 기존 동시 처리 수를 유지해요.
    const reservation = quota.reserve(entry.round); // 열 번째 전송 자리를 확정하는 순간 추가 생성과 접속을 차단해요.
    entry.busy = true; // 해당 세션의 이전 턴이 끝나기 전에는 다음 턴을 받지 않아요.
    inFlight += 1; // 예약한 한 질문을 실제 백엔드에 전달할 준비를 해요.
    const turn = entry.turn + 1; // 내부 대화 순서를 클라이언트가 훼손하지 못해요.
    let answer; // 마감 상태까지 확정한 뒤 최종 답변을 반환해요.
    try { // 한 질문은 선택한 한 모델로만 보내요.
      const result = await upstream('/api/free/sessions/' + entry.id + '/messages', { message: question, turn_number: turn }); // 검색과 답변 생성은 원래 내부 서비스가 실행해요.
      const body = result.body; // 검증을 거친 고객용 응답 계약을 읽어요.
      if (!(result.ok || result.status === 502) || body?.turn_number !== turn || typeof body.answer !== 'string' || !body.answer.trim()) throw problem(502, '답변을 완료하지 못했어요. 새 상담을 시작해 주세요.', 'session_required'); // 근거 검사를 건너뛰고 직접 안내하지 않아요.
      entry.turn = turn; // 실제로 소비한 턴을 다음 요청에 반영해요.
      const pages = [...new Set([...body.answer.matchAll(/매뉴얼 인쇄 쪽\s+(\d{1,3})(?=[;\],\s]|$)/g)].map((match) => Number(match[1])))]; // 기존 방식대로 매뉴얼 쪽을 붙여요.
      answer = { answer: body.answer, pages, displayStatus: body.display_status || body.status, turn }; // 내부 입력과 모델 추론 기록은 응답에 넣지 않아요.
    } catch (error) { // 전달 여부가 모호한 턴을 새 질문으로 반복하지 않아요.
      browsers.delete(cookie); // 연결 오류 뒤에는 새 세션을 만들 수 있어요.
      release(entry.id); // 불확실한 이전 대화는 닫아요.
      throw error.status ? error : problem(502, '모델 연결이 끊겼어요. 새 상담을 시작해 주세요.', 'session_required'); // 질문을 자동 재전송하지 않아요.
    } finally { // 연결 오류도 예약된 횟수를 되돌리지 않아요.
      entry.touched = Date.now(); // 정상 세션의 마지막 활동을 유지해요.
      entry.busy = false; // 응답이 끝났으므로 닫힌 회차에서 정리할 수 있어요.
      inFlight -= 1; // 처리가 끝난 요청을 동시 접속 수에서 빼요.
      cleanSessions(quota.finish(reservation)); // 이미 시작한 마지막 답변을 마친 뒤 세션을 분리해요.
    } // 장부 마감이 답변 본문을 없애지 않아요.
    return send(response, 200, { ...answer, quota: quota.status() }); // 마지막 허용 답변과 종료 상태를 함께 보여줘요.
  } // 차감은 하나의 공용 SQLite 트랜잭션으로만 해요.

  async function freeRoute(request, response, route) { // 이 목록에 있는 세 동작만 자유 대화에 연결해요.
    if (!full && route !== '/api/free/end') throw problem(403, '자유 대화는 완전 구현 모드에서 열립니다.', 'basic_mode'); // 기본 모드의 모델 요청을 서버에서도 막습니다.
    if (request.method !== 'POST' || !['/api/free/start', '/api/free/message', '/api/free/end'].includes(route)) throw problem(404, '해당 기능을 찾을 수 없어요.'); // 공개 요청으로 새 회차를 열 수 없어요.
    const origin = settings.MFP_PUBLIC_ORIGIN || 'http://' + request.headers.host; // 공개 배포 때는 HTTPS 주소가 기준이에요.
    if (request.headers.origin && request.headers.origin !== origin) throw problem(403, '이 사이트에서 다시 시도해 주세요.'); // 다른 사이트가 이용자의 세션을 임의로 움직이지 않아요.
    const cookie = /(?:^|;\s*)mfp_v3_session=([a-f0-9]{64})(?:;|$)/.exec(request.headers.cookie || '')?.[1]; // 서버에서 발급한 형태의 쿠키만 받아요.
    if (route === '/api/free/start') return start(request, response, cookie); // 연결은 질문을 쓰지 않아요.
    if (route === '/api/free/message') return message(request, response, cookie); // 여기만 모델 질문을 전송해요.
    await bodyOf(request, []); // 종료 시 다른 사용자의 세션은 지정할 수 없어요.
    const entry = browsers.get(cookie); // 인증된 현재 브라우저 상태만 확인해요.
    if (entry?.busy) throw problem(409, '현재 답변이 끝날 때까지 기다려 주세요.'); // 진행 중인 답변을 끊지 않아요.
    browsers.delete(cookie); // 종료한 세션을 다시 사용하지 않아요.
    release(entry?.id); // 내부 대화 세션도 정리해요.
    return send(response, 200, { closed: true, quota: quota.status() }); // 개인 세션을 끝내도 공용 횟수는 바뀌지 않아요.
  } // 운영자용 기능은 HTTP에 등록하지 않아요.

  app.on('request', (request, response) => { // 공용 제한이 적용된 새 화면의 진입점이에요.
    if (request.headers.host !== '127.0.0.1:' + request.socket.localPort || (request.headers.origin && request.headers.origin !== 'http://' + request.headers.host)) return send(response, 403, { error: '로컬 앱 주소를 확인해 주세요.' }); // 같은 컴퓨터의 앱 주소로 들어오는 요청만 처리합니다.
    let route; // 잘못된 요청 주소는 기존 오류 처리로 보내요.
    try { route = new URL(request.url, 'http://localhost').pathname; } catch { return existing(request, response); } // 같은 앱의 주소만 비교해요.
    const asset = assets.get(route); // 제공 가능한 새 화면 파일을 찾아요.
    const read = request.method === 'GET' || request.method === 'HEAD'; // 상태와 정적 파일에는 수정 동작이 없어요.
    if (read && asset) { // 고정 목록의 화면 파일만 서빙해요.
      const [content, type] = asset; // 공개 경로에서 파일 이름을 입력받지 않아요.
      response.writeHead(200, { 'Content-Type': type, 'Content-Length': content.length, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'" }); // 기존과 같이 같은 앱에서만 스크립트·스타일을 불러와요.
      return response.end(request.method === 'HEAD' ? undefined : content); // 머리말 확인과 실제 파일 다운로드를 구분해요.
    } // v2 선택 화면의 스타일·글꼴은 기존 경로를 재사용해요.
    const action = route === '/api/status' && read ? status(response) : route.startsWith('/api/free/') ? freeRoute(request, response, route) : null; // 공개 자유 대화 경로를 v3에서 전부 처리해요.
    if (!action) return existing(request, response); // 다른 기능은 기존 선택 엔진에서 처리해요.
    void action.catch((error) => { // 내부 예외 전문 없이 현재 이용 상태만 전달해요.
      if (!response.headersSent) send(response, error.status || 503, { error: error.status ? error.message : '현재 연결을 확인하지 못했어요. 잠시 뒤 다시 확인해 주세요.', code: error.tag, quota: quota.status() }); // 종료된 상태는 오류 응답에도 반영해요.
      else response.destroy(); // 이미 답변 전송이 시작됐다면 닫아요.
    }); // 실패로 질문을 더 허용하지 않아요.
  }); // 명시적으로 정의한 HTTP 경로만 사용해요.
  const sweep = setInterval(() => cleanSessions(quota.status()), 5000); // 외부 요청이 없어도 운영자가 닫은 회차를 정리해요.
  sweep.unref(); // 서버가 종료되는 것을 세션 정리 타이머가 막지 않아요.
  app.once('close', () => { clearInterval(sweep); quota.dispose(); }); // 웹 서버가 닫힐 때 로컬 장부를 정상적으로 정리해요.
  return app; // 테스트도 실제 운영과 동일한 진입점을 사용해요.
} // 앱을 다시 시작해도 새 회차는 만들어지지 않아요.

const host = '127.0.0.1'; // 로컬 컴퓨터에서만 엽니다.
const { spawn } = require('node:child_process'); // 시스템의 기본 브라우저를 엽니다.
if (require.main === module) { // 테스트에서 가져올 때에는 포트를 열지 않습니다.
  const port = Number(process.env.MFP_PORT || 8787); // 다른 앱과 겹치면 포트를 바꿀 수 있습니다.
  const app = createWebV4(process.argv.includes('--full') ? process.env : {}); // 로컬 앱을 준비합니다.
  app.on('error',() => { console.error('포트를 열지 못했습니다. 실행 중인 앱을 종료하거나 MFP_PORT를 변경하세요.'); process.exitCode = 1; }); // 종료 이유를 알립니다.
  app.listen(port,host,() => { // 외부 네트워크에는 노출하지 않습니다.
    const url = 'http://' + host + ':' + app.address().port; // 실제로 할당된 포트를 사용합니다.
    console.log('복합기 케어  ' + url + '\n이 창을 열어 두세요. 종료하려면 Ctrl+C를 누르세요.'); // 브라우저가 열리지 않을 때 주소를 제공합니다.
    if (!process.argv.includes('--open')) return; // 터미널 전용 실행에서는 브라우저를 띄우지 않습니다.
    const [program,...args] = process.platform === 'win32' ? ['rundll32.exe','url.dll,FileProtocolHandler',url] : [process.platform === 'darwin' ? 'open' : 'xdg-open',url]; // 플랫폼에 맞는 기본 브라우저를 호출합니다.
    const { MFP_GATEWAY_KEY, OPENAI_API_KEY, ...browserEnv } = process.env; // 인증 정보를 브라우저에 전달하지 않습니다.
    spawn(program,args,{stdio:'ignore',detached:true,env:browserEnv}).on('error',() => console.log('브라우저에 위 주소를 입력하세요.')).unref(); // 셸 해석 없이 실행합니다.
  }); // 준비 완료 후에만 페이지를 엽니다.
} // 직접 실행 끝입니다.
module.exports = { createWebV4 }; // 로컬 시험용 진입점입니다.
