#@title 기존 자유대화 정책에 검색·생성 HTTP 연결을 주입하는 GCP 계측 런타임 v3
#@markdown 환경 세션은 CPU에서 시작하고, 검색·모델이 실제 준비된 경우에만 기존 단일 생성·출처 검사를 실행한다.
from __future__ import annotations  # 모델 적재 없이 자료형 설명을 정의하는 도구예요.
import copy, hashlib, importlib, importlib.util, json, os, sys, time, uuid  # 원형·명시 모듈·설정·시간·세션 이름을 관리하는 도구예요.
from pathlib import Path  # 읽기 전용 자료와 실행 기록의 위치를 구분하는 도구예요.
from threading import RLock  # 준비와 세션 실행의 중복을 막는 도구예요.
from urllib.error import HTTPError, URLError  # 외부 연결 실패를 정상 답변과 구분하는 도구예요.
from urllib.parse import urlparse  # API 키를 보내는 대상의 실제 호스트를 검사하는 도구예요.
from urllib.request import Request, urlopen  # 별도 HTTP 라이브러리 없이 내부 API를 연결하는 도구예요.
VERSION = 'v3'  # 이번 로컬 연결 자료 시리즈의 정수 판이에요.
MODEL_ID = 'Qwen/Qwen3.8-27B'  # 실제 자체 호스팅 대상 모델의 이름이에요.
MODEL_REVISION = '1d4bf0f2ff6012fd82039f2fa52739d0dd7c60c0'  # 모델 가중치의 고정 전체 SHA예요.
LEGACY_RELATIVE = '개선 실험/후속분기_전수연결_v1/준비_v1/project'  # 정책·원문·조건 비교의 보존 위치예요.
SERVICE_RELATIVE = '개선 실험/자유대화_선택과저장답변_제거_v1/준비_v1/자유대화_서비스_v3.py'  # 실제 세션 처리 원형이에요.
BACKEND_RELATIVE = '개선 실험/자유대화_복수출처_공통처리_v1/준비_v1/자유대화_C13_연결_v11.py'  # 현재 출처 복원·단일 호출을 처리하는 원형이에요.

class RuntimeNotReady(RuntimeError):  # 모델이 없는 상태를 기술 답변으로 대체하지 않는 오류 도구예요.
    status_code = 503  # 앱 API가 서비스 미준비로 반환할 HTTP 상태예요.
    def __init__(self, detail):  # 비밀값 없는 준비 상태만 전달해요.
        self.detail = copy.deepcopy(detail)  # 호출자가 내부 준비 상태를 바꾸지 못하게 해요.
        super().__init__('free_runtime_not_ready')  # 예외 문자열에 API 키나 원시 추론을 넣지 않아요.

def _load(name, path):  # 기존 파일의 위치와 판을 명시해 적재하는 도구예요.
    spec = importlib.util.spec_from_file_location(name, Path(path))  # 다른 실험의 같은 이름을 자동 선택하지 않아요.
    module = importlib.util.module_from_spec(spec)  # 아직 모델이나 검색 객체를 만들지 않아요.
    spec.loader.exec_module(module)  # 순수 정책·직렬화 함수만 준비해요.
    return module  # 보존 파일 자체는 수정하지 않아요.

def _enabled(name, default=False):  # 환경 설정의 명시적인 참·거짓만 읽는 도구예요.
    value = os.environ.get(name)  # 비밀값은 반환하거나 기록하지 않아요.
    if value is None: return default  # 명시하지 않은 실제 모델 호출은 기본적으로 허용하지 않아요.
    if value.lower() not in {'true', 'false', '1', '0'}: raise ValueError('invalid_boolean_setting:' + name)  # 오타를 조용히 참으로 취급하지 않아요.
    return value.lower() in {'true', '1'}  # 문자열 false를 참으로 해석하지 않아요.

def _http(base, path, body=None, *, headers=None, timeout=5):  # 정확한 JSON 요청·응답만 처리하는 도구예요.
    url = base.rstrip('/') + path  # 내부 서비스의 고정 API 경로만 이어 붙여요.
    payload = json.dumps(body, ensure_ascii=False, allow_nan=False).encode() if body is not None else None  # 자료형·한글을 보존해요.
    request = Request(url, data=payload, headers={'Accept': 'application/json', 'Content-Type': 'application/json', **(headers or {})}, method='POST' if payload is not None else 'GET')  # 브라우저에 인증 키를 전달하지 않아요.
    try:  # 연결 실패와 서버의 미준비 응답을 구분해요.
        with urlopen(request, timeout=timeout) as response:  # 실제 서버의 상태와 응답만 읽어요.
            raw = response.read()  # 비어 있는 공식 vLLM health 응답도 구분해요.
            if not raw and path == '/health': return {'ready': True, 'status': 'http_health_ok'}  # 공식 생존 경로의 실제200만 허용해요.
            return json.loads(raw)  # 나머지 경로는 정확한 JSON 응답을 요구해요.
    except HTTPError as error:  # 준비되지 않은 모델을 정상 반환으로 바꾸지 않아요.
        raise RuntimeNotReady({'ready': False, 'reason': 'upstream_http_error', 'http_status': error.code, 'endpoint': path}) from None  # 인증 헤더나 응답 본문을 노출하지 않아요.
    except (URLError, TimeoutError, OSError, json.JSONDecodeError):  # 연결·시간·형식 오류를 명시해요.
        raise RuntimeNotReady({'ready': False, 'reason': 'upstream_unreachable_or_invalid_json', 'endpoint': path}) from None  # 로컬 주소 이외의 비밀 오류 문자열을 남기지 않아요.

class RemoteSearch:  # 기존 backend가 읽는 검색 메서드와 정적 메타정보를 연결하는 도구예요.
    def __init__(self, url, metadata):  # 실제 준비된 검색 서버의 자료만 받아요.
        self.url, self.configuration = url, copy.deepcopy(metadata['configuration'])  # 검색의 실제 설정을 보존해요.
        self.chunks, self.links = copy.deepcopy(metadata['source_chunks']), {'chunk_links': copy.deepcopy(metadata['chunk_links'])}  # 필수 범위·출처 검사 자료예요.
        self.guards, self.hashes = copy.deepcopy(metadata['record_guard_results']), copy.deepcopy(metadata['record_hashes'])  # 보류 검사 결과와 정확한 기록 판을 연결해요.
    def search(self, **kwargs):  # 기존 실제 검색 호출의 전체 필드를 원격으로 보내요.
        return _http(self.url, '/search', kwargs, timeout=float(os.environ.get('SEARCH_TIMEOUT_SECONDS', '600')))  # 임의 BM25·저장 답변 경로로 우회하지 않아요.
    def record_guard(self, record):  # 전달 기록이 원래 메타정보와 같은지 먼저 검사해요.
        rid = record['record_id']  # 원형 기록 식별번호만 사용해요.
        digest = hashlib.sha256(json.dumps(record, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()).hexdigest()  # 본문·조건·주의를 모두 대조해요.
        if self.hashes.get(rid) != digest: raise ValueError('remote_record_changed_or_unregistered')  # 변경된 자료에 과거 보류 판정을 적용하지 않아요.
        return copy.deepcopy(self.guards[rid])  # 기존 검색기가 실제 계산한 보호 결과를 반환해요.

class RemoteGenerator:  # 실제 생성과 사용량·실패·시간을 기록하는 HTTP 연결 도구예요.
    def __init__(self, owner):  # 모델 경로와 기록 위치를 공유하는 도구예요.
        self.owner = owner  # 고객의 상태를 별도 전역 변수에 복사하지 않아요.
    def generate(self, messages, request_id, role='answer'):  # 실제 모델 요청 한 번을 수행하는 도구예요.
        from services.app.measurement_v1 import digest, reserve_openai, usage_summary, utc_now, write_new  # 계측과 승인 예산 도구를 명시적으로 불러와요.
        owner, started = self.owner, time.perf_counter()  # 생성 경계의 시작 시각을 재요.
        body, reservation, network_started, response = {}, None, False, None  # 네트워크 전 실패와 실제 호출 후 실패를 구분해요.
        prefix = owner.logs_dir / 'model_calls' / (request_id + '_v3')  # 새 계측 판의 기록 이름이에요.
        base = {'artifact_version': 'v3', 'artifact_kind': 'http_generation_call', 'request_id': request_id, 'role': role, 'backend': owner.backend_name, 'created_at_utc': utc_now(), 'messages_sha256': digest(messages), 'model_revision': MODEL_REVISION if owner.backend_name == 'vllm' else None}  # 실행 원형과 실제 입력의 연결 정보를 남겨요.
        try:  # 성공·설정 오류·실제 네트워크 실패를 모두 구분해서 남겨요.
            if owner.backend_name == 'vllm':  # 기존 모델과 실제 샘플링 설정을 보존해요.
                body = {'model': MODEL_ID, 'messages': messages, 'temperature': 0.7, 'top_p': 0.8, 'top_k': 20, 'seed': 42, 'max_tokens': 33536, 'stream': False, 'chat_template_kwargs': {'enable_thinking': True, 'reasoning_effort': 'xhigh', 'preserve_thinking': False}}  # 기존 합산 출력 설정은 유지하고 과거 분리 한도와 같다고 주장하지 않아요.
                headers = None  # 내부 추론 서버에 OpenAI 키를 전달하지 않아요.
            else:  # 승인된 실제 Sol API 설정만 사용해요.
                model = os.environ.get('OPENAI_MODEL', '').strip()  # 실제 공개 API 모델 이름을 읽어요.
                if not model or not os.environ.get('OPENAI_API_KEY'): raise RuntimeNotReady({'ready': False, 'reason': 'openai_configuration_missing'})  # 개인 키와 모델 설정이 없으면 호출하지 않아요.
                maximum = int(os.environ.get('OPENAI_MAX_COMPLETION_TOKENS', '33536'))  # 연결 확인의 출력 합산 상한을 요청에도 명시해요.
                body = {'model': model, 'messages': messages, 'stream': False, 'reasoning_effort': os.environ.get('OPENAI_REASONING_EFFORT', 'xhigh'), 'max_completion_tokens': maximum, 'service_tier': 'default'}  # 기본 표준 요금으로 연결하고 다른 모델의 샘플링 필드를 넣지 않아요.
                reservation = reserve_openai(owner.logs_dir, request_id, messages, model, maximum)  # 실제 전송 전에 3달러 이내의 보수적 비용을 예약해요.
                headers = {'Authorization': 'Bearer ' + os.environ['OPENAI_API_KEY']}  # 비밀 키는 전송 헤더에서만 사용해요.
            attempt = {**base, 'status': 'attempt_prepared', 'request_body_without_secrets': body, 'budget_reservation': reservation, 'network_call_may_follow': True}  # 중간에 프로세스가 종료돼도 준비된 유료 요청의 흔적을 남겨요.
            write_new(str(prefix) + '_attempt.json', attempt)  # 생성 전에 실제 입력 원형을 별도 기록해요.
            network_started = True  # 이후 오류는 과금 여부가 미확인일 수 있어요.
            response = _http(owner.model_url, '/v1/chat/completions', body, headers=headers, timeout=float(os.environ.get('MODEL_TIMEOUT_SECONDS', '1800')))  # 실패한 요청을 자동으로 반복하지 않아요.
            choices, usage = response.get('choices', []), response.get('usage', {})  # 실제 공급자의 답변과 계수를 읽어요.
            if len(choices) != 1 or not isinstance(choices[0].get('message', {}).get('content'), str): raise ValueError('one_complete_model_response_required')  # 잘린 형식이나 누락 답변을 코드로 만들어 보완하지 않아요.
            message = choices[0]['message']  # 고객 최종 내용과 내부 추론을 나눠요.
            summary = usage_summary(response) if owner.backend_name == 'openai' else {'input_tokens': usage.get('prompt_tokens'), 'output_tokens': usage.get('completion_tokens'), 'reasoning_tokens': (usage.get('completion_tokens_details') or {}).get('reasoning_tokens'), 'cost_usd_upper_estimate': None, 'cost_status': 'GPU_host_cost_recorded_separately', 'raw_usage': usage}  # GPU 모델 토큰에 API 단가를 곱하지 않아요.
            result = {**base, 'status': 'generated', 'model': response.get('model'), 'requested_model': body['model'], 'response': message['content'], 'reasoning_content': message.get('reasoning_content'), 'prompt': {'input_tokens': usage.get('prompt_tokens')}, 'metrics': {**summary, 'generation_elapsed_seconds': time.perf_counter() - started, 'ttft_seconds': None, 'ttft_status': 'not_measured_nonstreaming', 'first_valid_customer_display_seconds': None, 'customer_display_status': 'requires_client_or_browser_measurement'}, 'request_body_without_secrets': body, 'provider_response': response, 'budget_reservation': reservation, 'generation_budget_contract': 'combined33536_separate_reasoning32768_final768_not_verified', 'cost_is_provider_invoice': False}  # 원시 출력·사용량과 실제 고객 표시를 구분해요.
            write_new(str(prefix) + '.json', result)  # 기존 실행을 덮지 않고 새 실제 결과를 남겨요.
            return result  # 기존 상담 backend가 JSON·출처·정책을 그대로 검사해요.
        except Exception as error:  # 실제 생성 실패와 설정·예산 차단을 함께 보존해요.
            observed_usage = response.get('usage') if isinstance(response, dict) else None  # 응답 형식 검사 실패에도 공급자가 반환한 실제 계수를 보존해요.
            failure_metrics = usage_summary(response) if owner.backend_name == 'openai' and isinstance(observed_usage, dict) else {'input_tokens': observed_usage.get('prompt_tokens') if isinstance(observed_usage, dict) else None, 'output_tokens': observed_usage.get('completion_tokens') if isinstance(observed_usage, dict) else None, 'raw_usage': observed_usage}  # 실제 공급자 계수를 미확인 실패와 구분해요.
            failure = {**base, 'status': 'failed', 'requested_model': body.get('model'), 'request_body_without_secrets': body, 'error_type': type(error).__name__, 'error_detail': error.detail if isinstance(error, RuntimeNotReady) else None, 'generation_elapsed_seconds': time.perf_counter() - started, 'network_started': network_started, 'possible_charge': network_started, 'actual_cost_usd': None, 'usage_status': 'provider_usage_available' if isinstance(observed_usage, dict) else 'unavailable_after_failure', 'provider_response': response, 'prompt': {'input_tokens': failure_metrics.get('input_tokens')}, 'metrics': failure_metrics, 'budget_reservation': reservation, 'automatic_retry': False}  # 비밀이 섞일 수 있는 예외 문자열은 기록하지 않아요.
            write_new(str(prefix) + '_failure.json', failure)  # 실패를 비용 0이나 정상 답변으로 바꾸지 않아요.
            raise  # 기존 앱이 실제 오류 응답을 처리하도록 전달해요.


class FreeRuntime:  # CPU 세션과 준비된 실제 자유형 서비스를 연결하는 도구예요.
    def __init__(self, project_root, search_url, model_url, backend_name, logs_dir):  # 생성자에서는 검색·모델을 호출하지 않아요.
        if backend_name not in {'vllm', 'openai'}: raise ValueError('unknown_generation_backend')  # 임의 모델 경로를 받지 않아요.
        self.project_root, self.logs_dir = Path(project_root).resolve(), Path(logs_dir).resolve()  # 자료와 기록의 절대 경로예요.
        if self.logs_dir == self.project_root or self.logs_dir.is_relative_to(self.project_root): raise ValueError('runtime_logs_must_be_outside_readonly_project')  # 보존 자료에 실행 기록을 쓰지 않아요.
        self.search_url, self.model_url, self.backend_name = search_url.rstrip('/'), model_url.rstrip('/').removesuffix('/v1'), backend_name  # API 경로의 중복만 정리해요.
        if backend_name == 'openai':  # OpenAI 키를 로컬 추론 컨테이너에 전달하지 않아요.
            destination = urlparse(self.model_url)  # 사용자가 넘긴 URL의 실제 전송 대상을 확인해요.
            if destination.scheme != 'https' or destination.hostname != 'api.openai.com' or destination.username or destination.password or destination.query or destination.fragment: raise ValueError('official_https_openai_base_url_required')  # 잘못된 내부 주소·외부 프록시에 키를 보내지 않아요.
        self._lock, self._backend = RLock(), None  # 실제 backend는 준비 확인 후 한 번 연결해요.
        service_module = _load('docker_free_service_v3_' + backend_name, self.project_root / SERVICE_RELATIVE)  # 기존 대화·세션·후속 금지 검사를 재사용해요.
        self.service = service_module.FreeConversationService(output_dir=self.logs_dir / 'sessions')  # 환경 세션은 모델 연결 없이 시작할 수 있어요.
    def status(self):  # 실제 호출 없이 현재 설정과 내부 서비스 준비 상태를 반환해요.
        reasons, search, model = [], {'ready': False}, {'ready': False}  # 없는 상태를 준비 완료로 추정하지 않아요.
        if not _enabled('FREE_MODEL_CALLS_ENABLED'): reasons.append('model_calls_disabled')  # 사용자 설정에 따라 실제 생성을 차단해요.
        try: search = _http(self.search_url, '/readyz', timeout=0.35)  # 실제 검색 계산은 수행하지 않는 짧은 준비 확인이에요.
        except RuntimeNotReady as error: search = error.detail  # 검색 미준비는 정직한 상태로 표시해요.
        if search.get('ready') is not True: reasons.append('search_not_ready')  # 검색 없이 직접 모델 호출로 우회하지 않아요.
        if self.backend_name == 'openai':  # 키가 없는 API 경로에 네트워크 요청을 보내지 않아요.
            configured = bool(os.environ.get('OPENAI_API_KEY') and os.environ.get('OPENAI_MODEL', '').strip())  # 비밀 문자열 자체는 응답에 포함하지 않아요.
            model = {'ready': configured, 'status': 'configured_not_remotely_verified' if configured else 'configuration_missing'}  # 설정 확인과 실제 API 성공을 구분해요.
        else:  # 자체 추론 서버의 실제 준비 여부만 확인해요.
            try: model = _http(self.model_url, '/readyz', timeout=0.35)  # CPU 미연결 서비스도 명시503을 반환할 수 있어요.
            except RuntimeNotReady as error:  # 공식 vLLM의 표준 준비 경로도 지원해요.
                if error.detail.get('http_status') == 404:  # 미준비503을 다른 경로로 우회하지 않아요.
                    try: _http(self.model_url, '/health', timeout=0.35); model = {'ready': True, 'status': 'vllm_health_ok'}  # 실제 vLLM 적재 완료 상태만 사용해요.
                    except RuntimeNotReady as fallback_error: model = fallback_error.detail  # 실제 연결 실패를 숨기지 않아요.
                else: model = error.detail  # 실패 원인 범주만 반환해요.
        if model.get('ready') is not True: reasons.append('generation_backend_not_ready')  # 실제 모델이 없으면 준비 완료가 아니에요.
        return {'artifact_version': VERSION, 'backend': self.backend_name, 'ready': not reasons, 'reasons': reasons, 'search': search, 'model': model, 'model_calls_enabled': _enabled('FREE_MODEL_CALLS_ENABLED'), 'execution_kind': 'real_http_dependencies_only', 'saved_answer_fallback': False}  # 테스트 대역이나 가짜 답변 경로는 없어요.
    def _connect(self):  # 실제 서비스 준비 뒤에만 정적 정책·출처 자료를 연결해요.
        if self._backend is not None: return  # 동일 런타임의 세션 정책을 도중에 바꾸지 않아요.
        metadata = _http(self.search_url, '/metadata', timeout=30)  # 실제 검색 서버가 검증한 CPU 자료를 받아요.
        if metadata.get('metadata_complete') is not True: raise RuntimeNotReady({'ready': False, 'reason': 'search_metadata_incomplete'})  # 일부 자료만으로 출처 검사를 생략하지 않아요.
        legacy = self.project_root / LEGACY_RELATIVE  # 보존 상담·조건 코드의 실제 위치예요.
        for path in (legacy, legacy / '상담', legacy / '정보추출'):  # 원형 모듈의 정상 상대 import를 준비해요.
            if str(path) not in sys.path: sys.path.insert(0, str(path))  # 설치된 다른 프로젝트를 자동 선택하지 않아요.
        backend_module = _load('docker_free_backend_v11_' + self.backend_name, self.project_root / BACKEND_RELATIVE)  # 현재 직렬화·복수 인용 처리를 그대로 적재해요.
        routing = importlib.import_module('상담.routing_contract_v2')  # 원형 네 필드·정식 인용 검사를 사용해요.
        matcher = importlib.import_module('selection_condition_matcher_v1')  # 실제 확정 조건·미확인·회차 비교를 보존해요.
        prompts = _load('docker_free_base_instruction_' + self.backend_name, legacy / '상담/hf_generation_v1.py')  # 원형 상담 지시 문자열만 준비해요.
        access = RemoteSearch(self.search_url, metadata)  # 검색 계산은 앱 프로세스에 적재하지 않아요.
        catalog = routing.validate_topic_catalog(metadata['topic_catalog'])  # 기존18주제 분류 목록을 검증해요.
        self._backend = backend_module.FreeDialogueC13Backend(access, RemoteGenerator(self), topic_catalog=catalog, routing_inspector=routing.inspect_routing_output, source_chunks=access.chunks, chunk_links=access.links['chunk_links'], record_guard=access.record_guard, policy_rows=metadata['policy_rows'], condition_matcher=matcher.match_conditions, scope_registry=metadata['scope_registry'], base_instruction=prompts.SYSTEM_INSTRUCTION_V2, output_dir=self.logs_dir / 'backend_turns')  # 최종5·필수범위·출처·정책 검사를 원형 그대로 연결해요.
        self._backend.execution_kind = 'local_docker_http_' + self.backend_name  # 과거HF 실행·평가 완료와 구분해요.
        self.service.backend = self._backend  # 현재 런타임의 실제 검색·생성 경계를 연결해요.
    def start_session(self, environment):  # 최초 네 환경 묶음만으로 CPU 세션을 만들어요.
        with self._lock: return self.service.start_session(environment, 'local_' + uuid.uuid4().hex)  # 평가ID·미래 대본·저장답변을 받지 않아요.
    def respond(self, session_id, text, *, turn_number=None):  # 실제 준비된 서비스에 현재 고객 문장 하나만 제출해요.
        with self._lock:  # 같은 세션·턴의 중복 호출을 막아요.
            state = self.status()  # 생성 전에 검색·모델 설정을 먼저 확인해요.
            if state['ready'] is not True: raise RuntimeNotReady(state)  # 미준비 요청은 모델 호출·고객 응답 기록을 만들지 않아요.
            self._connect()  # 실제 준비된 정적 자료만 최초 연결해요.
            return self.service.submit_text(session_id, text, turn_number=turn_number)  # 중복·전체이력·출처 검사를 기존 서비스가 처리해요.

def build_runtime(project_root, search_url, model_url, backend_name, logs_dir):  # 앱 main이 사용하는 고정 생성 함수예요.
    return FreeRuntime(project_root, search_url, model_url, backend_name, logs_dir)  # 생성만으로 모델이나 검색을 실행하지 않아요.


