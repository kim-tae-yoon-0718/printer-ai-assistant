#@title 웹앱 전용 자유 대화 모델 연결 v2
#@markdown 기존 RAG와 예산 예약을 유지하면서 모델별 미준비 이유를 앱 서버에 알려줘요.
from datetime import datetime, timezone  # 예산 사용량을 UTC 날짜별로 계산해요.
from decimal import Decimal, ROUND_FLOOR  # 일일 달러 상한을 정수 마이크로달러로 저장해요.
import hashlib  # 검증된 원래 런타임 파일인지 확인해요.
import hmac  # 앱 게이트웨이와 내부 API 사이의 열쇠를 확인해요.
import importlib.util  # 원래 GCP 자유형 연결기를 정확한 파일에서 불러와요.
import json  # 모델 입력의 크기와 공급자 응답을 읽어요.
import os  # 서버 키와 활성 환경을 브라우저 밖에서 유지해요.
from pathlib import Path  # 소스와 예산 기록의 경로를 나눠요.
import re  # 내부 서버가 발급한 세션 ID만 처리해요.
import sqlite3  # Sol 호출 예약을 재시작 뒤에도 유지해요.
from threading import RLock  # 고객 세션 시작과 종료를 순서대로 처리해요.
import time  # 한동안 쓰지 않은 상담을 만료해요.
from typing import Literal  # 실제로 연결할 모델 두 가지만 허용해요.

from fastapi import FastAPI, HTTPException, Request  # 내부 상담 계약을 HTTP로 노출해요.
from fastapi.responses import JSONResponse  # 정상 고객 응답과 준비 문제를 구분해요.
from pydantic import BaseModel, ConfigDict, Field  # 임의 이력·역할을 요청에서 받지 않아요.


REPOSITORY = Path(__file__).resolve().parents[1]  # 기본 원형 파일은 같은 저장소 안에 있어요.
CORE_FILE = Path(os.environ.get('MFP_CORE_RUNTIME_PATH', str(REPOSITORY / 'full/services/app/free_runtime_v3.py')))  # 컨테이너에서 원형 위치를 명시할 수 있어요.
CORE_SHA = 'f4832e7bcd4485a6e87c645d2829c97cdeaeeafacb91ef2b0dffaf5b285c5f2e'  # 이전 실제 비교에 적용한 자유형 런타임 지문이에요.
assert hashlib.sha256(CORE_FILE.read_bytes()).hexdigest() == CORE_SHA  # 다른 런타임을 조용히 사용하지 않아요.
spec = importlib.util.spec_from_file_location('_mfp_web_original_runtime_v3', CORE_FILE)  # 현재 구현만 명시해서 불러와요.
core = importlib.util.module_from_spec(spec)  # 모듈을 불러오는 것만으로 모델을 호출하지 않아요.
spec.loader.exec_module(core)  # 원형 검색·출처·조건 동작은 그대로 사용해요.

GATEWAY_KEY = os.environ.get('MFP_GATEWAY_KEY', '')  # 브라우저에 제공하지 않는 별도 내부 열쇠예요.
if len(GATEWAY_KEY) < 24:  # 키가 없는 내부 API를 실수로 열지 않아요.
    raise RuntimeError('MFP_GATEWAY_KEY must have at least 24 characters')  # 운영 설정만 확인해요.
PROJECT = Path(os.environ.get('PROJECT_ROOT', str(REPOSITORY / 'local/runtime/project')))  # 승인 자료를 읽기만 하는 프로젝트 경로예요.
DATA = Path(os.environ.get('MFP_BACKEND_DATA', str(REPOSITORY / 'local/records'))).resolve()  # 원본 프로젝트 밖에 사용량 상한만 기록해요.
SEARCH_URL = os.environ.get('SEARCH_URL', 'http://127.0.0.1:8001')  # 기존 검색 서비스의 승인된 사설 주소예요.
VLLM_URL = os.environ.get('VLLM_BASE_URL', 'http://127.0.0.1:8000/v1')  # 기존 B+C 27B의 내부 주소예요.
SOL_ID = 'gpt-6.1-sol'  # 검증한 GPT-6.1 Sol 버전만 지정해요.
FP8 = 'Qwen/Qwen3.8-27B-FP8'  # 실제 27B FP8 모델명인지 확인해요.
MAX_OUTPUT = 33536  # 검증된 기존 추론·출력 합산 최대치예요.
SESSION_TTL = 3600  # 현재 자유 대화 세션의 메모리 보관을 한 시간으로 잡아요.
SOL_USD = Decimal(os.environ.get('MFP_SOL_DAILY_USD', '0'))  # 공개 전에 별도의 Sol 호출 예산을 명시해요.
if not SOL_USD.is_finite() or SOL_USD < 0:  # 잘못된 상한을 무제한으로 해석하지 않아요.
    raise ValueError('MFP_SOL_DAILY_USD must be finite and nonnegative')  # 금액 형식의 운영 오류만 알려요.
SOL_DAILY_MICRO = int((SOL_USD * 1_000_000).to_integral_value(rounding=ROUND_FLOOR))  # 예산의 소수점 오차를 피합니다.
os.environ['OPENAI_MODEL'] = SOL_ID  # 기존 준비 검사가 확인할 정확한 모델 값이에요.
SESSION_LOCK = RLock()  # 세션을 만료하는 동안 다른 대화가 읽지 않게 해요.
SESSIONS = {}  # 고객 이력은 런타임에서 분리하고 여기서는 모델과 활동 시각만 보관해요.


def estimated_microdollars(input_tokens, output_tokens):  # 공식 장문·캐시 쓰기 요금까지 포함한 보수 상한을 계산해요.
    return 5 * input_tokens + 15 * output_tokens  # 100만 토큰 단가를 마이크로달러에 적용해요.


def reserve_sol(request_id, messages):  # Sol 네트워크를 열기 전에 일일 잔액을 원자적으로 예약해요.
    units = len(json.dumps(messages, ensure_ascii=False, separators=(',', ':')).encode('utf-8')) + 4096  # 바이트 상한에 메시지 프레이밍 여유를 더해요.
    amount = estimated_microdollars(units, MAX_OUTPUT)  # 실제 청구액과 구분한 보수 예약치예요.
    day = datetime.now(timezone.utc).date().isoformat()  # 하루의 경계를 서버에서 정해요.
    DATA.mkdir(parents=True, exist_ok=True, mode=0o700)  # 내부 사용량 장부만 기록해요.
    with sqlite3.connect(DATA / 'sol_limits_v1.sqlite3', timeout=5) as database:  # 한 요청의 예약을 단일 트랜잭션으로 확인해요.
        database.execute('CREATE TABLE IF NOT EXISTS usage(id TEXT PRIMARY KEY, day TEXT NOT NULL, amount INTEGER NOT NULL)')  # 질문이나 키를 저장하지 않아요.
        database.execute('BEGIN IMMEDIATE')  # 같은 비용 자리를 두 요청이 예약하지 못하게 해요.
        used = database.execute('SELECT COALESCE(SUM(amount), 0) FROM usage WHERE day = ?', (day,)).fetchone()[0]  # 실제 예약 합계를 다시 읽어요.
        if used + amount > SOL_DAILY_MICRO:  # 설정한 상한 안에서만 외부 API로 나가요.
            raise core.RuntimeNotReady({'ready': False, 'reason': 'sol_budget_limit'})  # 정상 기술 답변으로 가장하지 않아요.
        database.execute('INSERT INTO usage VALUES (?, ?, ?)', (request_id, day, amount))  # 재시작 뒤에도 이 호출 시도를 보존해요.
    return amount  # 응답이 오면 공급자 토큰과 다시 대조해요.


def settle_sol(request_id, reserved, usage):  # 정상 완료 후의 실제 계수로 사용량을 대조해요.
    sent, received = usage.get('prompt_tokens'), usage.get('completion_tokens')  # 추론은 출력에 이미 포함돼요.
    if type(sent) is not int or type(received) is not int or min(sent, received) < 0:  # 실제 토큰 계수가 없으면 예약치를 유지해요.
        return  # 실패한 호출을 0원으로 되돌리지 않아요.
    spent = estimated_microdollars(sent, received)  # 실제 공급자 토큰의 보수 금액이에요.
    with sqlite3.connect(DATA / 'sol_limits_v1.sqlite3', timeout=5) as database:  # 성공한 요청만 그 요청의 행을 갱신해요.
        database.execute('UPDATE usage SET amount = ? WHERE id = ?', (spent, request_id))  # 실제 관측이 크면 전체 장부에도 그대로 반영해요.
    if spent > reserved:  # 보수 추정 상한을 벗어난 경우 운영자가 확인할 정보를 남겨요.
        print('sol_reservation_underestimated', flush=True)  # 원문이나 고객 정보는 운영 로그에 넣지 않아요.


class ProviderGeneration:  # 기존 단일 자유형 연결의 생성기 계약만 구현해요.
    def __init__(self, runtime):  # 현재 세션에 실제로 대응하는 서버를 받아요.
        self.runtime = runtime  # 중간에 다른 서버를 고르지 않아요.

    def generate(self, messages, request_id, role='answer'):  # RAG의 실제 근거·대화 메시지로 한 번만 요청해요.
        provider = self.runtime.backend_name  # 해당 세션이 고른 모델을 유지해요.
        started = time.perf_counter()  # 원래 런타임이 사용할 생성 시간을 재요.
        body = {'messages': messages, 'stream': False}  # 검증 완료 전 원시 조각을 브라우저로 보내지 않아요.
        headers = None  # 자체 호스팅에는 API 키를 전달하지 않아요.
        reserved = None  # 두 모델의 비용 구조가 달라 Sol만 금액을 예약해요.
        if provider == 'openai':  # 검증된 Sol 설정과 공식 API를 사용해요.
            body.update(model=SOL_ID, reasoning_effort='xhigh', max_completion_tokens=MAX_OUTPUT, service_tier='default')  # 이전 실제 시험의 응답 설정이에요.
            reserved = reserve_sol(request_id, messages)  # 상한이 없거나 부족하면 여기서 멈춰요.
            headers = {'Authorization': 'Bearer ' + os.environ['OPENAI_API_KEY']}  # 키는 전송 헤더에만 있어요.
        else:  # 검증한 B+C 27B의 생성 설정을 적용해요.
            body.update(model=core.MODEL_ID, temperature=0.7, top_p=0.8, top_k=20, seed=42, max_tokens=MAX_OUTPUT, chat_template_kwargs={'enable_thinking': True, 'reasoning_effort': 'xhigh', 'preserve_thinking': False})  # 27B의 기존 샘플링과 추론 옵션이에요.
        response = core._http(self.runtime.model_url, '/v1/chat/completions', body, headers=headers, timeout=270)  # 기존 HTTP 호출기에서 응답을 한 번만 받아요.
        usage = response.get('usage') or {}  # 실제로 계수된 공급자 사용량을 읽어요.
        if reserved is not None:  # API 호출의 실제 계수만 예약 장부에 반영해요.
            settle_sol(request_id, reserved, usage)  # 기존 평가 장부에는 쓰지 않아요.
        choices = response.get('choices', [])  # 완성된 한 개의 정상 응답만 사용해요.
        if len(choices) != 1 or not isinstance(choices[0].get('message', {}).get('content'), str):  # 잘린 출력으로 답변을 만들지 않아요.
            raise ValueError('valid_generation_content_required')  # 기존 파이프라인에서 정상 안내와 구분해요.
        return {'status': 'generated', 'response': choices[0]['message']['content'], 'prompt': {'input_tokens': usage.get('prompt_tokens')}, 'metrics': {'generation_elapsed_seconds': time.perf_counter() - started, 'output_tokens': usage.get('completion_tokens')}}  # 고객 답변 검사에 필요한 원시 본문만 메모리로 넘겨요.


class WebRuntime(core.FreeRuntime):  # 기존 환경·검색·출처 연결을 재사용해요.
    def __init__(self, model_url, name):  # 모델별 세션과 승인된 검색 서버를 연결해요.
        super().__init__(PROJECT, SEARCH_URL, model_url, name, DATA / name)  # 보관 위치는 원본과 분리해요.
        self.service.output_dir = None  # 기존 평가처럼 질문·답변 원형을 파일로 기록하지 않아요.

    def status(self):  # 생성 요청 없이 해당 모델이 실제 연결됐는지만 확인해요.
        if self.backend_name == 'vllm' and core._enabled('MFP_QWEN_DISABLED'):  # Sol 검색만 운영할 때는 27B의 준비 상태도 조회하지 않아요.
            return {'ready': False, 'reason': 'qwen_disabled'}  # 내부 API에서도 27B의 새 세션·추론을 차단해요.
        ready = super().status()  # 사용 허용·검색 가용성·키 설정 상태를 확인해요.
        if not ready['model_calls_enabled']:  # 운영 설정에서 사용을 닫았는지 확인해요.
            return {'ready': False, 'reason': 'models_paused'}  # 생성 금지 상태를 앱에 알려줘요.
        if self.backend_name == 'openai' and SOL_DAILY_MICRO <= 0:  # 사용자 지정 예산이 없는 Sol은 잠가요.
            return {'ready': False, 'reason': 'sol_budget'}  # 상한 설정이 없어 차단됐음을 표시해요.
        if not ready['model'].get('ready'):  # 키 설정 여부와 27B 가동 여부를 구분해요.
            reason = 'sol_not_configured' if self.backend_name == 'openai' else 'qwen_unavailable'  # 각 모델의 직접 원인을 골라요.
            return {'ready': False, 'reason': reason}  # 키·주소·포트는 보내지 않아요.
        if not ready['search'].get('ready'):  # 모델과 검색이 모두 준비돼야 답변을 만들어요.
            return {'ready': False, 'reason': 'search_unavailable'}  # 매뉴얼 검색 장애를 생성 모델 연결 실패와 구분해요.
        if self.backend_name == 'vllm':  # 지정한 27B 가중치와 실제 연결을 대조해요.
            try: models = core._http(self.model_url, '/v1/models', timeout=1).get('data', [])  # 모델 적재 상태만 확인해요.
            except core.RuntimeNotReady: return {'ready': False, 'reason': 'qwen_unavailable'}  # 내부 오류 전문을 고객에게 노출하지 않아요.
            if not any(row.get('id') == core.MODEL_ID and row.get('root') == FP8 for row in models):  # 지정한 FP8 가중치가 적재됐는지 확인해요.
                return {'ready': False, 'reason': 'qwen_model_mismatch'}  # 다른 가중치로 자동 전환하지 않아요.
        return {'ready': True}  # 기존 검사와 이전에 확인된 설정을 모두 만족했어요.

    def _connect(self):  # 검색에 영향을 주지 않고 웹용 생성기에 연결해요.
        if self._backend is None:  # 첫 실제 질문 전에만 초기화해요.
            super()._connect()  # 승인된 C13 근거·인용·정책 검사 원형을 읽어요.
            self._backend.generator = ProviderGeneration(self)  # 평가용 과금·원형 기록과 분리한 새 생성기예요.
            self._backend.output_dir = None  # 모델 프롬프트와 기술 원형을 파일에 쓰지 않아요.

    def respond(self, session_id, text, *, turn_number=None):  # 기존 세션도 현재 모델 중지 상태를 따르게 해요.
        if self.backend_name == 'vllm' and core._enabled('MFP_QWEN_DISABLED'):  # Sol만 허용하는 운영 중에는 27B 응답을 시작하지 않아요.
            raise core.RuntimeNotReady({'ready': False, 'reason': 'qwen_disabled'})  # 준비되지 않은 다른 모델로 자동 전환하지 않아요.
        return super().respond(session_id, text, turn_number=turn_number)  # 열려 있는 모델의 근거 검색과 답변 검사를 그대로 사용해요.

    def release(self, session_id):  # 더 이상 사용할 수 없는 고객 상담을 메모리에서 정리해요.
        with self._lock, self.service._lock:  # 실제 생성·세션 등록과 동시에 지우지 않아요.
            self.service._sessions.pop(session_id, None)  # 다른 사람의 세션을 재사용하지 않아요.


RUNTIMES = {'vllm': WebRuntime(VLLM_URL, 'vllm'), 'openai': WebRuntime('https://api.openai.com/v1', 'openai')}  # 두 경로 모두 서버에서만 구성해요.
api = FastAPI(title='복합기 케어 내부 상담', docs_url=None, redoc_url=None, openapi_url=None)  # 외부 문서 기능을 열지 않아요.


class Environment(BaseModel):  # 네 환경 그룹의 공개 값만 받아요.
    model_config = ConfigDict(extra='forbid', strict=True)  # 의도하지 않은 필드나 자동 변환을 막아요.
    product_model: Literal['L6490', 'L6460']  # 지원된 제품만 사용해요.
    client_device: str = Field(min_length=1, max_length=80)  # 문제를 겪는 기기를 그대로 받습니다.
    os_family: str = Field(min_length=1, max_length=80)  # 고객이 확인한 운영체제예요.
    os_version: str = Field(min_length=1, max_length=80)  # 고객이 확인한 운영체제 버전이에요.
    connection_method: str = Field(min_length=1, max_length=30)  # 기존 서비스가 연결방식 열거 값을 다시 검사해요.


class Start(BaseModel):  # 내부 게이트웨이가 보내는 최초 세션이에요.
    model_config = ConfigDict(extra='forbid', strict=True)  # 응답 모델이나 이력을 묵시적으로 바꾸지 않아요.
    backend: Literal['openai', 'vllm']  # 고정된 두 모델만 실행해요.
    environment: Environment  # 고객 환경만 전달해요.


class Message(BaseModel):  # 생성에는 현재 질문 한 개만 받아요.
    model_config = ConfigDict(extra='forbid', strict=True)  # 임의 role이나 역사 값을 거절해요.
    message: str = Field(min_length=1, max_length=1500)  # 게이트웨이와 같은 길이 상한이에요.
    turn_number: int = Field(ge=1, le=12)  # 세션별 실제 모델 요청 수를 제한해요.


@api.middleware('http')  # 일반 인터넷에서 모델 API로 직접 가지 못하게 해요.
async def require_gateway(request: Request, call_next):  # 서버끼리만 공유한 값인지를 검사해요.
    incoming = request.headers.get('X-MFP-Gateway-Key', '').encode('utf-8')  # 키를 로그나 응답에 쓰지 않아요.
    if not hmac.compare_digest(incoming, GATEWAY_KEY.encode('utf-8')):  # 허가되지 않은 요청은 설정 상태도 볼 수 없어요.
        return JSONResponse({'error': 'not_authorized'}, status_code=403)  # 키 일치 여부만 알려요.
    return await call_next(request)  # 게이트웨이가 만든 요청만 원래 서비스로 보내요.


@api.get('/api/status')  # GET으로 실제 생성 없이 연결 여부를 확인해요.
def status():  # 선택한 모델의 준비 상태를 따로 보여줘요.
    return {'free': {name: runtime.status() for name, runtime in RUNTIMES.items()}}  # 내부 URL이나 API 키는 없어요.


@api.post('/api/free/sessions', status_code=201)  # 한 고객의 새 대화를 시작해요.
def start(payload: Start):  # 환경 입력의 실제 유효성을 기존 서비스에서 검사해요.
    runtime = RUNTIMES[payload.backend]  # 한 가지 모델을 새 세션에 연결해요.
    if not runtime.status()['ready']:  # 유료 생성 권한이 없는 설정에서는 시작하지 않아요.
        raise HTTPException(503, 'not_ready')  # UI에서 다른 모델이나 선택 상담을 고를 수 있어요.
    with SESSION_LOCK:  # 만료 세션 정리와 실제 새 환경 생성은 순서대로 처리해요.
        now = time.monotonic()  # 시스템 시계 변경과 관계없이 활동 시간을 계산해요.
        for session_id, (model, touched, busy) in list(SESSIONS.items()):  # 다른 고객의 대화를 가져오지 않아요.
            if not busy and now - touched > SESSION_TTL:  # 답변 중인 세션은 정리하지 않아요.
                RUNTIMES[model].release(session_id)  # 실제 앱 메모리에서 기존 이력을 비워요.
                SESSIONS.pop(session_id)  # 이 세션 번호를 다시 사용할 수 없어요.
        if len(SESSIONS) >= 1024:  # 메모리 대화 수를 제한해요.
            raise HTTPException(503, 'session_capacity')  # 선택 상담은 별개로 계속 쓸 수 있어요.
        try: created = runtime.start_session(payload.environment.model_dump())  # 원형 환경 검사를 거쳐 세션을 생성해요.
        except ValueError as failure: raise HTTPException(422, 'invalid_environment') from failure  # 입력 오류만 표시해요.
        identifier = created['session_id']  # 실제 내부 상담 번호를 기억해요.
        SESSIONS[identifier] = (payload.backend, now, False)  # 사용자가 고른 모델은 도중에 바꾸지 않아요.
    return {'session_id': identifier, 'backend': payload.backend}  # 게이트웨이에 내부 조회용 값만 반환해요.


@api.post('/api/free/sessions/{session_id}/messages')  # 해당 상담에 자유문장 하나를 추가해요.
def message(session_id: str, payload: Message):  # 과거 이력은 해당 런타임의 세션에서만 읽어요.
    with SESSION_LOCK:  # 같은 세션의 생성 요청을 순서대로 처리해요.
        item = SESSIONS.get(session_id) if re.fullmatch(r'local_[a-f0-9]{32}', session_id) else None  # 서버가 정한 세션 값만 처리해요.
        if not item or time.monotonic() - item[1] > SESSION_TTL: raise HTTPException(404, 'session_missing')  # 다른 고객의 기록은 읽지 않아요.
        if item[2]: raise HTTPException(409, 'session_busy')  # 대화 진행 중 두 번째 생성을 막아요.
        model = item[0]  # 해당 세션에서 처음 선택한 모델만 사용해요.
        SESSIONS[session_id] = (model, time.monotonic(), True)  # 생성 중이라는 사실을 기록해요.
    try:  # 실제 검색 근거를 바탕으로 답변을 생성해요.
        turn = RUNTIMES[model].respond(session_id, payload.message, turn_number=payload.turn_number)  # 원래 세션·출처 검사와 동일한 흐름이에요.
    except core.RuntimeNotReady as error: raise HTTPException(503, 'not_ready') from error  # 미준비 시 모델을 바꾸거나 재호출하지 않아요.
    except ValueError as error: raise HTTPException(422, 'invalid_message') from error  # 임의 턴 입력을 그대로 거절해요.
    finally:  # 시스템의 실제 세션 상태를 갱신해요.
        with SESSION_LOCK: SESSIONS[session_id] = (model, time.monotonic(), False)  # 준비 상태는 다음 질문에서 다시 확인해요.
    result = turn['result']  # 고객에게 보여주도록 검사된 문장만 골라요.
    response = {'status': result['status'], 'display_status': result.get('display_status'), 'answer': result['served_response'], 'turn_number': turn['request']['turn_number']}  # 추론·검색 원형·로그는 반환하지 않아요.
    return JSONResponse(response, status_code=502 if result['status'] == 'pipeline_error' else 200)  # 오류는 기술 답변과 구분해요.


@api.post('/api/free/sessions/{session_id}/close')  # 사용자에게 종료를 제공하는 내부 경로예요.
def close(session_id: str):  # 해당 자유 대화만 메모리에서 없애요.
    with SESSION_LOCK:  # 진행 중인 모델 호출을 중단하거나 다른 요청으로 바꾸지 않아요.
        item = SESSIONS.get(session_id)  # 게이트웨이가 발급 경로에서 가진 세션이에요.
        if item and item[2]: raise HTTPException(409, 'session_busy')  # 응답을 기다린 다음에만 닫을 수 있어요.
        if item:  # 이미 종료한 세션에는 별도 파일을 만들지 않아요.
            RUNTIMES[item[0]].release(session_id)  # 실제 이력을 런타임 메모리에서 정리해요.
            SESSIONS.pop(session_id)  # 종료한 번호를 다음 모델에 재사용하지 않아요.
    return {'closed': True}  # 종료만 확인하고 대화 문장은 반환하지 않아요.
