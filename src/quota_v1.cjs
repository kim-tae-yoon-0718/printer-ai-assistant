// #@title 두 모델이 공유하는 자유 대화 열 번 장부 v1
// #@markdown 방문자와 모델 구분 없이 전송을 합산하고 운영자가 다시 열기 전까지 종료를 영속 저장해요.
'use strict'; // 암묵적인 전역 값 변경을 막아요.
const fs = require('node:fs'); // 공개 파일과 떨어진 저장 디렉터리를 준비해요.
const path = require('node:path'); // 웹앱과 운영 도구가 동일한 장부를 찾아요.
const { randomUUID } = require('node:crypto'); // 중복되지 않는 질문 처리 식별자를 만들어요.
const { DatabaseSync } = require('node:sqlite'); // 여러 방문자의 요청이 같은 10번째 자리를 잡지 않게 해요.

const LIMIT = 10; // Sol과 Qwen 27B가 공유하는 질문 상한이에요.
const LEASE_MS = 6 * 60 * 1000; // 서버가 중단된 경우 기존 요청의 처리 시간만 제한해요.
const problem = (status, message, tag) => Object.assign(new Error(message), { status, tag }); // 외부에 공개할 오류만 전달해요.

function openQuota(settings = process.env) { // 웹 서버와 운영 명령이 같은 장부를 열어요.
  const file = settings.MFP_V3_QUOTA_DB || path.join(__dirname, '.runtime', 'free_quota_v1.sqlite3'); // 고객에게 서빙하는 경로와 분리해요.
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true, mode: 0o700 }); // 로컬 운영 기록을 위한 경로를 준비해요.
  const db = new DatabaseSync(file); // 재시작 뒤에도 과거 소진 상태를 보존해요.
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;'); // 예약을 같은 디스크의 원자적 작업으로 보존해요.
  db.exec('CREATE TABLE IF NOT EXISTS windows (id INTEGER PRIMARY KEY, opened INTEGER NOT NULL, closed INTEGER, used INTEGER NOT NULL DEFAULT 0 CHECK(used BETWEEN 0 AND 10)); CREATE TABLE IF NOT EXISTS requests (id TEXT PRIMARY KEY, window_id INTEGER NOT NULL, expires INTEGER NOT NULL, finished INTEGER);'); // 토큰·질문 내용·개인정보 없이 사용 상태만 남겨요.
  const latest = db.prepare('SELECT * FROM windows ORDER BY id DESC LIMIT 1'); // 현재 운영자가 연 마지막 회차만 사용해요.

  function transaction(work) { // 운영 상태와 질문 수를 한 번에 확인하고 바꿔요.
    db.exec('BEGIN IMMEDIATE'); // 여러 방문자가 동시에 누르는 경우에도 새 기록을 직렬화해요.
    try { const answer = work(); db.exec('COMMIT'); return answer; } catch (error) { db.exec('ROLLBACK'); throw error; } // 일부만 반영된 실행을 만들지 않아요.
  } // 모델 서버 응답을 기다리는 동안 장부를 잠그지 않아요.

  function pending(id) { // 이미 받았지만 아직 끝나지 않은 요청을 계산해요.
    return db.prepare('SELECT COUNT(*) AS n FROM requests WHERE window_id=? AND finished IS NULL AND expires>?').get(id, Date.now()).n; // 장애로 멈춘 요청은 횟수를 보존하되 시간이 지나면 다시 열 수 있어요.
  } // 실패한 생성 시도를 돌려주거나 재호출하지 않아요.

  function status() { // 누구에게나 보여주는 남은 횟수와 상태예요.
    const row = latest.get(); // 일자·재접속·모델을 바꾸어도 같은 마지막 회차를 봐요.
    if (!row) return { open: false, remaining: 0, limit: LIMIT, round: 0, finishing: false }; // 운영자가 첫 회차를 열기 전에는 닫혀 있어요.
    const open = row.closed === null && row.used < LIMIT; // 열 번째 자리를 넘길 수 없어요.
    return { open, remaining: open ? LIMIT - row.used : 0, limit: LIMIT, round: row.id, finishing: !open && pending(row.id) > 0 }; // 전체 차단 중에도 이미 전달한 마지막 답변은 끝까지 수신할 수 있어요.
  } // 시작 상태가 브라우저 저장소에 의존하지 않아요.

  function requireOpen(round) { // 현재 브라우저나 요청이 시작한 회차의 유효성을 확인해요.
    const state = status(); // 항상 서버의 최신 상태를 사용해요.
    if (!state.open || (round !== undefined && round !== state.round)) throw problem(423, '자유 대화가 닫혔어요. 운영자가 다시 열면 이용할 수 있어요.', 'quota_closed'); // 브라우저 재시작·키 변경으로 열 수 없어요.
    return state; // 실제 질문 전에 현재 회차를 고정해요.
  } // 공개 클라이언트는 이 함수를 통해 상태를 바꾸지 못해요.

  function reserve(round) { // 모델로 보낼 수 있는 질문만 실제 전송 직전에 횟수를 기록해요.
    return transaction(() => { // 조건 검사와 마지막 자리 확정을 묶어요.
      const state = requireOpen(round); // 모든 방문자가 같은 총합을 사용해요.
      const id = randomUUID(); // 질문 본문과 전혀 무관한 무작위 식별자예요.
      const now = Date.now(); // 마지막 허용 질문의 시간을 보관해요.
      db.prepare('UPDATE windows SET used=used+1,closed=CASE WHEN used+1=? THEN ? ELSE closed END WHERE id=?').run(LIMIT, now, state.round); // 열 번째 예약에서 추가 전송을 즉시 차단해요.
      db.prepare('INSERT INTO requests(id,window_id,expires) VALUES (?,?,?)').run(id, state.round, now + LEASE_MS); // 이미 보낸 요청을 응답 실패로 다시 사용할 수 없어요.
      return id; // 응답을 마칠 때 이 기록만 닫아요.
    }); // 두 사람의 동시 요청도 10회를 넘지 않아요.
  } // 잘못된 입력·검색 필터·화면 이동에는 호출하지 않아요.

  function finish(id) { // 모델 응답을 확정한 뒤 처리 중 표시를 끝내요.
    db.prepare('UPDATE requests SET finished=? WHERE id=? AND finished IS NULL').run(Date.now(), id); // 같은 요청을 다시 종료해도 수량은 그대로예요.
    return status(); // 현재 회차의 실제 종료 상태를 반환해요.
  } // 10번째 답변을 고객에게 반환할 때도 이미 닫힌 상태예요.

  function reopen() { // 운영 명령에서만 별개 회차를 만들어 질문을 열어요.
    return transaction(() => { // 반복해서 같은 회차를 초기화하는 실수를 막아요.
      const current = status(); // 이미 열린 상태나 마감 처리 중인지 확인해요.
      if (current.open) throw problem(409, '이미 열린 회차예요. 기존 남은 횟수를 유지해요.', 'already_open'); // 열린 회차의 집계를 고치지 않아요.
      if (current.finishing) throw problem(409, '마지막 응답 처리 중이에요. 잠시 뒤 열어 주세요.', 'finishing'); // 진행 중인 요청이 새 회차와 섞이지 않게 해요.
      db.prepare('INSERT INTO windows(opened) VALUES (?)').run(Date.now()); // 과거 회차를 지우지 않고 새 10회를 시작해요.
      return status(); // 새로 연 회차 번호와 정확한 잔여 수를 확인해요.
    }); // 웹 API에는 이 함수를 연결하지 않아요.
  } // 방문자에게 공개하는 키나 비밀번호를 사용하지 않아요.

  function close() { // 운영자가 남은 횟수가 있더라도 현재 자유 대화를 닫을 수 있어요.
    db.prepare('UPDATE windows SET closed=? WHERE id=(SELECT MAX(id) FROM windows) AND closed IS NULL').run(Date.now()); // 이미 받은 요청만 마무리해요.
    return status(); // 닫힌 뒤 자동으로 초기화하지 않아요.
  } // 공개 주소에서는 운영자 명령을 받을 수 없어요.

  return { status, requireOpen, reserve, finish, reopen, close, dispose: () => db.close() }; // 허용 상태와 수량을 한 모듈에서만 처리해요.
} // 재접속과 재시작은 질문 수를 변경하지 않아요.
module.exports = { openQuota, LIMIT, problem }; // 운영 명령과 서버가 같은 장부 정책을 사용해요.
