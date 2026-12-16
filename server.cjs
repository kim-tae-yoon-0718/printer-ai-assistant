// #@title 복합기 케어 로컬 실행기
// #@markdown 내 PC에서 선택 상담을 열고, 사용자가 연결한 모델에만 자유 대화 요청을 보냅니다.
'use strict'; // 선언하지 않은 변수의 사용을 막습니다.
const http = require('node:http'); // 외부 패키지 없이 웹 요청을 받습니다.
const { readFileSync } = require('node:fs'); // 지정된 화면 파일만 읽습니다.
const { join } = require('node:path'); // 실행 위치와 무관하게 파일 경로를 계산합니다.
const { randomBytes } = require('node:crypto'); // 연결마다 별도의 임의 번호를 만듭니다.
const { spawn } = require('node:child_process'); // 기본 브라우저에서 앱을 엽니다.
const { catalog } = require('./src/catalog.cjs'); // 공개상담 자료를 읽습니다.
const { present, directory } = require('./src/choice.cjs'); // 원본 선택 엔진을 불러옵니다.
const { createChat } = require('./src/chat.cjs'); // 검색과 모델 연결을 담당합니다.
const { readPages } = require('./src/pages.cjs'); // 사용자가 준비한 설명서의 해당 쪽을 조회합니다.
const host = '127.0.0.1'; // 내 컴퓨터의 브라우저만 받습니다.
const ttl = 30 * 60 * 1000; // 30분간 사용하지 않은 연결을 만료합니다.
const issue = (status,message) => Object.assign(new Error(message), {status}); // 공개할 오류만 지정합니다.
async function readBody(req) { // 짧은 JSON 요청 하나를 받습니다.
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw issue(415,'JSON 요청만 지원합니다.'); // 외부 폼 전송을 거부합니다.
  const chunks = []; // 수신한 바이트를 순서대로 보관합니다.
  let size = 0; // 분할 요청도 크기를 합산합니다.
  for await (const part of req) { // 들어오는 데이터를 차례대로 읽습니다.
    size += part.length; // UTF-8 바이트 단위로 측정합니다.
    if (size > 32768) throw issue(413,'입력이 너무 깁니다. 상담을 다시 시작해 주세요.'); // 과도한 본문을 거부합니다.
    chunks.push(part); // 허용된 데이터만 결합합니다.
  } // 수신을 마칩니다.
  try { // 문법과 최상위 자료형을 확인합니다.
    const obj = JSON.parse(Buffer.concat(chunks).toString('utf8')); // 한글을 보존해 객체로 변환합니다.
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) return obj; // 일반 객체만 사용합니다.
  } catch { /* 잘못된 원문은 표시하지 않습니다. */ }
  throw issue(400,'요청 형식이 올바르지 않습니다.'); // 본문을 노출하지 않습니다.
} // 본문 검사 끝입니다.
function createApp({ chat, now = Date.now } = {}) { // 비용 없이 모의 모델과 시간을 주입할 수도 있습니다.
  const sessions = new Map(); // API 키와 최근 대화는 프로세스 안에만 보관합니다.
  const prune = () => { for (const [id,s] of sessions) if (now()-s.at >= ttl) sessions.delete(id); }; // 사용하지 않은 키를 주기적으로 버립니다.
  const directoryData = directory(); // 333개 문의의 실제 선택 경로를 준비합니다.
  const assets = new Map([['/','index.html'],['/app.js','app.js'],['/style.css','style.css']]); // 외부에서 열 수 있는 파일을 고정합니다.
  const types = {html:'text/html', js:'text/javascript',css:'text/css'}; // 자산별 응답 형식입니다.
  const server = http.createServer(async (req,res) => { // 한 요청씩 로컬에서 처리합니다.
    res.setHeader('Cache-Control','no-store'); // 대화와 연결 번호를 캐시에 남기지 않습니다.
    res.setHeader('X-Content-Type-Options','nosniff'); // 파일 종류를 브라우저가 임의로 바꾸지 않게 합니다.
    res.setHeader('Referrer-Policy','no-referrer'); // 외부 설명서에 로컬 주소를 전달하지 않습니다.
    res.setHeader('Content-Security-Policy',"default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"); // 앱의 요청과 스크립트를 현재 출처로 한정합니다.
    const json = (status,data) => res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'}).end(JSON.stringify(data)); // 한글 JSON을 반환합니다.
    try { // 입력과 모델 오류를 구분합니다.
      const authority = host + ':' + req.socket.localPort; // 실제 수신한 포트로 허용 주소를 계산합니다.
      if (req.headers.host !== authority || (req.headers.origin && req.headers.origin !== 'http://' + authority)) throw issue(403,'로컬 앱에서만 이용할 수 있습니다.'); // 다른 출처의 요청을 거절합니다.
      if (req.method === 'GET' && assets.has(req.url)) { // 고정된 고객 화면만 제공합니다.
        const file = assets.get(req.url); // 사용자 경로를 파일 이름으로 쓰지 않습니다.
        const data = readFileSync(join(__dirname,'public',file)); // 검증된 파일을 읽습니다.
        return res.writeHead(200,{'Content-Type':types[file.split('.').pop()]+'; charset=utf-8'}).end(data); // 문자 인코딩을 유지합니다.
      } // 정적 파일 응답을 마칩니다.
      if (req.method === 'GET' && req.url === '/api/start') return json(200,{screen:present(),directory:directoryData,vllm:Boolean(process.env.MFP_VLLM_BASE_URL),manual:Boolean(process.env.MFP_MANUAL_JSON)}); // 설정 유무만 표시합니다.
      if (req.method !== 'POST' || !['/api/choice','/api/connect','/api/ask','/api/disconnect'].includes(req.url)) throw issue(404,'요청한 화면을 찾을 수 없습니다.'); // 다른 경로는 거절합니다.
      const input = await readBody(req); // 요청 자료를 검증합니다.
      if (req.url === '/api/choice') { // 이 경로에서는 인증과 모델 연산이 전혀 필요 없습니다.
        const screen = present(input.ids); // 원래 선택 흐름을 실행합니다.
        return json(200,{...screen,excerpts:readPages(screen.pages)}); // 설정한 로컬 문서가 있다면 직접 볼 수 있게 합니다.
      } // 선택 상담 끝입니다.
      prune(); // 만료된 연결부터 정리합니다.
      const id = req.headers['x-session']; // 새로고침하면 사라지는 탭별 연결 번호입니다.
      if (req.url === '/api/disconnect') return json(200,{closed:sessions.delete(id)}); // 연결 정보와 이력을 동시에 버립니다.
      if (req.url === '/api/connect') { // 사용자가 연결 버튼을 눌렀을 때만 모델 목록을 확인합니다.
        if (sessions.size >= 20) throw issue(429,'기존 연결을 해제한 뒤 다시 시도해 주세요.'); // 메모리에 유지할 세션을 제한합니다.
        const { provider, model, key } = input; // 화면에서 받은 공급자와 자격 정보입니다.
        chat ??= createChat(catalog); // 선택 상담은 별도 자료나 API 없이 실행됩니다.
        const verified = await chat.check({provider,model,key}); // 답변을 생성하지 않고 모델 목록에서 찾습니다.
        const token = randomBytes(32).toString('hex'); // 추측하기 어려운 연결 번호를 만듭니다.
        sessions.delete(id); // 같은 탭의 이전 연결은 폐기합니다.
        sessions.set(token,{provider,model:verified.model,key,at:now(),history:[],busy:false}); // 디스크와 로그에 쓰지 않습니다.
        return json(200,{token,model:verified.model}); // 입력한 API 키는 돌려주지 않습니다.
      } // 모델 연결이 끝났습니다.
      const s = sessions.get(id); // 현재 탭의 연결을 찾습니다.
      if (!s) throw issue(401,'모델에 다시 연결해 주세요. 30분 동안 사용하지 않으면 연결이 만료됩니다.'); // 만료 후 재연결을 안내합니다.
      if (s.busy) throw issue(409,'앞선 답변을 기다려 주세요.'); // 중복 비용을 방지합니다.
      const { question,device } = input; // 외부에서 지정한 대화 이력은 사용하지 않습니다.
      if (typeof question !== 'string' || !question.trim() || question.length > 1500 || typeof device !== 'string' || device.length > 120) throw issue(400,'기기와 질문을 확인해 주세요.'); // 허용 길이를 검사합니다.
      s.busy = true; // 응답이 올 때까지 중복 요청을 차단합니다.
      try { // 기기별로 사용자가 보낸 최근 대화만 사용합니다.
        const history = s.device === device && !input.reset ? s.history : []; // 기기 변경 시 앞선 조건을 섞지 않습니다.
        const {answer,pages} = await chat.ask({provider:s.provider,model:s.model,key:s.key,question,device,history}); // 근거 검색과 모델 요청을 수행합니다.
        if (!sessions.has(id)) throw issue(401,'연결이 종료되었습니다.'); // 종료된 대화는 재개하지 않습니다.
        s.history = history.concat({role:'user',content:question},{role:'assistant',content:answer}).slice(-6); // 최근 세 쌍만 유지합니다.
        s.device = device; // 조건이 바뀌면 이전 대화를 제외합니다.
        s.at = now(); // 마지막 사용 시간을 갱신합니다.
        return json(200,{answer,pages,excerpts:readPages(pages)}); // 답변과 검증한 출처를 함께 표시합니다.
      } finally { s.busy = false; } // 오류 후에도 다음 질문을 받습니다.
    } catch (err) { // 알려진 오류만 한국어로 표시합니다.
      const safe = [400,401,403,404,409,413,415,429,500,502,503].includes(err.status); // 시스템 오류나 요청 본문 노출을 막습니다.
      return json(safe ? err.status : 500,{error:safe ? err.message : '처리하지 못했습니다. 새 상담으로 다시 시작해 주세요.'}); // 서버 내부 정보는 숨깁니다.
    } // 요청 처리가 끝났습니다.
  }); // 로컬 서버 구성 끝입니다.
  const timer = setInterval(prune,30000).unref(); // 만료 후 최대 30초 안에 연결 기록을 정리합니다.
  server.on('close',() => { clearInterval(timer); sessions.clear(); }); // 종료 시 모든 연결을 해제합니다.
  return server; // 실행기와 테스트에 같은 서버를 제공합니다.
} // 앱 생성 끝입니다.
if (require.main === module) { // 테스트에서 가져올 때에는 포트를 열지 않습니다.
  const port = Number(process.env.MFP_PORT || 8787); // 다른 앱과 겹치면 포트를 바꿀 수 있습니다.
  const app = createApp(); // 로컬 앱을 준비합니다.
  app.on('error',() => { console.error('포트를 열지 못했습니다. 실행 중인 앱을 종료하거나 MFP_PORT를 변경하세요.'); process.exitCode = 1; }); // 종료 이유를 알립니다.
  app.listen(port,host,() => { // 외부 네트워크에는 노출하지 않습니다.
    const url = 'http://' + host + ':' + app.address().port; // 실제로 할당된 포트를 사용합니다.
    console.log('복합기 케어  ' + url + '\n이 창을 열어 두세요. 종료하려면 Ctrl+C를 누르세요.'); // 브라우저가 열리지 않을 때 주소를 제공합니다.
    if (!process.argv.includes('--open')) return; // 터미널 전용 실행에서는 브라우저를 띄우지 않습니다.
    const [program,...args] = process.platform === 'win32' ? ['rundll32.exe','url.dll,FileProtocolHandler',url] : [process.platform === 'darwin' ? 'open' : 'xdg-open',url]; // 플랫폼에 맞는 기본 브라우저를 호출합니다.
    spawn(program,args,{stdio:'ignore',detached:true}).on('error',() => console.log('브라우저에 위 주소를 입력하세요.')).unref(); // 셸 해석 없이 실행합니다.
  }); // 준비 완료 후에만 페이지를 엽니다.
} // 직접 실행 끝입니다.
module.exports = { createApp }; // 로컬 시험용 진입점입니다.
