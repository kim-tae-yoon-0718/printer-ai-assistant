#@title 기존 C13 검색을 명시 설정 뒤에만 적재하는 검색 계측 런타임 v5
#@markdown 기본 상태는 CPU 준비 확인만 제공하고, GPU·동일 가중치·자료가 준비된 명시 실행에서만 기존 검색을 연결한다.
from __future__ import annotations  # 적재 시점과 자료형 설명을 분리하는 도구예요.
import ast, copy, gc, hashlib, importlib, importlib.util, json, os, sys, threading, time, types, uuid  # 순수 적재·원형·지문·설정·잠금·기록을 관리하는 도구예요.
from pathlib import Path  # 읽기 전용 자료와 새 검색 기록의 위치를 구분하는 도구예요.
VERSION = 'v5'  # 이번 Docker 검색 연결 시리즈의 정수 판이에요.
LEGACY_RELATIVE = '개선 실험/후속분기_전수연결_v1/준비_v1/project'  # 같은 검색·조건·보류 원형의 위치예요.
MANIFEST_RELATIVE = '검색_실행/전체원문_BM25_v1/시도_001/실행_연결목록_v1.json'  # 기존1042청크·661기록의 고정 명세예요.
EMBED_MODEL = ('BAAI/bge-m3', '5617a9f61b028005a4858fdac845db406aefb181')  # 원래 CPU 질의 임베딩 모델과 SHA예요.
RERANK_MODEL = ('Qwen/Qwen3-Reranker-8B', '77d193c791ed757ca307ee72715aa132723da912')  # 같은8B 관련성 모델과 전체 SHA예요.

class SearchNotReady(RuntimeError):  # 검색 미연결을 가짜 근거로 바꾸지 않는 오류 도구예요.
    def __init__(self, detail):  # API에 공개할 준비 상태만 보관해요.
        self.detail = copy.deepcopy(detail)  # 상태를 외부 수정과 분리해요.
        super().__init__('search_not_ready')  # 비밀 설정이나 전체 오류를 예외 문자열에 넣지 않아요.

def read_json(path):  # 고정 JSON의 한글·자료형을 그대로 읽는 도구예요.
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))  # BOM 유무만 허용해요.

def canonical(value):  # 본문·조건·주의·순서의 내용 지문을 계산하는 도구예요.
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()).hexdigest()  # 실제 원형의 동일성을 비교해요.

def write_new(path, value):  # 새 계산만 덮어쓰기 없이 보관하는 도구예요.
    path = Path(path)  # 명시된 새 실행 경로만 사용해요.
    path.parent.mkdir(parents=True, exist_ok=True)  # 원형 자료 밖의 기록 폴더를 준비해요.
    with path.open('x', encoding='utf-8') as stream: json.dump(value, stream, ensure_ascii=False, indent=2, allow_nan=False)  # 과거 점수·기록은 덮지 않아요.

def load_module(name, path):  # 현재 검색 보조 코드의 정확한 위치를 적재하는 도구예요.
    spec = importlib.util.spec_from_file_location(name, Path(path))  # 임의 설치 모듈 대신 명시 판을 선택해요.
    module = importlib.util.module_from_spec(spec)  # 모델을 자동 준비하지 않아요.
    spec.loader.exec_module(module)  # 정의만 적재하고 평가 factory는 호출하지 않아요.
    return module  # 보존 원형 자체는 수정하지 않아요.

def build_access(project_root, logs_dir):  # 실제 GPU 검색을 명시적으로 준비하는 함수예요.
    root, logs = Path(project_root).resolve(), Path(logs_dir).resolve()  # 실행 자료와 기록을 분리해요.
    legacy = root / LEGACY_RELATIVE  # 동일 조건·출처·보류 구현이에요.
    if logs == root or logs.is_relative_to(root): raise ValueError('search_logs_must_be_outside_readonly_project')  # 보존 자료에 새 점수를 기록하지 않아요.
    if os.environ.get('SEARCH_GPU_SHARING_CONFIRMED', '').lower() not in {'true', '1'}: raise RuntimeError('GPU_MEMORY_BUDGET_CONFIRMATION_REQUIRED')  # vLLM과8B의 메모리가 자동 확보된다고 가정하지 않아요.
    os.environ['HF_HUB_OFFLINE'], os.environ['TRANSFORMERS_OFFLINE'] = '1', '1'  # 서버 시작 중 원치 않는 대형 모델 다운로드를 하지 않아요.
    import numpy as np  # 실제 검색을 켰을 때만 벡터 계산 도구를 적재해요.
    import torch  # 기본 CPU 상태 확인에서는 GPU 라이브러리를 요구하지 않아요.
    from huggingface_hub import snapshot_download  # 지정한 캐시의 고정 가중치 존재만 확인하는 도구예요.
    if not torch.cuda.is_available() or not torch.cuda.is_bf16_supported(): raise RuntimeError('NVIDIA_CUDA_BF16_REQUIRED_NO_CPU_OR_MODEL_FALLBACK')  # AMD·다른 모델·낮은 정밀도로 대체하지 않아요.
    for model_id, revision in (EMBED_MODEL, RERANK_MODEL):  # 두 실제 검색 모델의 같은 판을 확인해요.
        snapshot = Path(snapshot_download(model_id, revision=revision, local_files_only=True, token=False, allow_patterns=['*.json', '*.safetensors', '*.model', '*.tiktoken', '*.txt', '*.py', '*.jinja'] + (['pytorch_model.bin'] if model_id == EMBED_MODEL[0] else [])))  # 네트워크·인증 추가 없이 로컬 캐시만 확인해요.
        if snapshot.name != revision or not (snapshot / 'config.json').is_file() or not ((snapshot / 'pytorch_model.bin').is_file() if model_id == EMBED_MODEL[0] else any(snapshot.glob('*.safetensors'))): raise RuntimeError('PINNED_MODEL_WEIGHTS_NOT_CACHED:' + model_id)  # 설정만 받은 캐시를 완성 가중치로 보지 않아요.
    for path in (legacy, legacy / '실행지원', legacy / '정보추출', legacy / '상담'):  # 기존 검색 모듈의 정상 상대 연결을 준비해요.
        if str(path) not in sys.path: sys.path.insert(0, str(path))  # 다른 프로젝트의 설치 위치를 자동 선택하지 않아요.
    dense = importlib.import_module('검색.dense_encoder_v1')  # 원형 BGE 입력·계산 함수를 사용해요.
    learned = importlib.import_module('검색.learned_reranker_v2')  # 원형 yes/no 로짓차 점수 함수를 사용해요.
    source = legacy / '실행지원/c10_model_only_runtime_v1.py'  # Frozen 검색 클래스의 보존 원형이에요.
    parsed = ast.parse(source.read_text(encoding='utf-8-sig'), filename=str(source))  # 평가 실행기를 import하지 않고 클래스 정의만 선택해요.
    selected = [node for node in parsed.body if isinstance(node, ast.ClassDef) and node.name in {'FrozenEncoder', 'FrozenReranker'}]  # [1] 기존 벡터, [2] 기존 점수 재사용 도구만 적재해요.
    if len(selected) != 2: raise ValueError('FROZEN_SEARCH_CLASS_SET_CHANGED')  # 변경된 파일을 임의로 해석하지 않아요.
    frozen = types.ModuleType('docker_preserved_frozen_search_v1')  # 평가셋·답변 생성기와 독립인 적재 공간이에요.
    frozen.__dict__.update(Path=Path, np=np, json=json, hashlib=hashlib, time=time, write_new=write_new, DenseEncoder=dense.DenseEncoder, EMBED_ID=dense.MODEL_ID, EMBED_SHA=dense.MODEL_REVISION, document_text=dense.document_text, embed_digest=dense.digest, LearnedReranker=learned.LearnedReranker, rerank_digest=learned.digest)  # 원형 클래스가 쓰는 정확한 공통 도구만 주입해요.
    exec(compile(ast.Module(body=selected, type_ignores=[]), str(source), 'exec'), frozen.__dict__)  # 선택한 원형 클래스 두 개의 의미를 그대로 실행해요.
    view = read_json(legacy / '핵심어역할자료/검색뷰_v2.json')  # 현재 검색 표현 원형이에요.
    encoder = frozen.FrozenEncoder(view, legacy / '고정검색계산/embedding', logs / 'embedding')  # 기존 문서 벡터를 내용 지문으로 대조하며 재사용해요.
    reranker = frozen.FrozenReranker(legacy / '고정검색계산/reranker_pairs', logs / 'reranker_pairs')  # 같은 모델·입력·점수식으로 연결해요.
    if reranker.metadata.get('model_id') != RERANK_MODEL[0] or reranker.metadata.get('revision') != RERANK_MODEL[1]: raise ValueError('RERANKER_IDENTITY_CHANGED')  # 캐시 모델이 바뀌면 중단해요.
    references = importlib.import_module('검색.c12_reference_graph_v1')  # 검증된 원문 참조그래프만 읽어요.
    c13 = importlib.import_module('검색.c13_scope_access_v1')  # 현재 검색·조건·범위 투영을 그대로 사용해요.
    graph = references.load_graph(legacy / '참조자료/참조그래프_v2.json')  # 그래프 자체의 내용 지문을 검증해요.
    if graph.graph['source_search_view_canonical_sha256'] != canonical(view): raise ValueError('SEARCH_GRAPH_VIEW_MISMATCH')  # 다른 검색 표현의 그래프를 섞지 않아요.
    access = c13.C13ScopeSearchAccess(MANIFEST_RELATIVE, legacy, encoder, reranker, view, reference_graph=graph, scope_registry_path=legacy / '참조자료/적용범위_원문연결_v1.json')  # 동일1042·661·19의 검색 자료를 연결해요.
    recovery_dir = root / '개선 실험/자유대화_본문균형_검색보강_개발58_v1'  # 현재 활성 검색 보강의 위치예요.
    sentence = load_module('docker_free_sentence_search_v1', recovery_dir / '문장별검색_연결_v1.py')  # 평가 진입점의 연쇄 적재 없이 검색 함수만 읽어요.
    sentence.attach_sentence_search(access)  # 현재 문장별 검색을 먼저 연결해요.
    for name in ('본문균형_검색연결_v1', '개별내용_문서표현_v1', '개별내용_검색연결_v2'):  # 의존 순서대로 실제 검색 도구만 적재해요.
        path = (recovery_dir / (name + '.py')).resolve()  # 같은 자유형 폴더의 명시 판이에요.
        if name in sys.modules:  # 다른 실험에서 같은 이름을 적재했는지 확인해요.
            if Path(sys.modules[name].__file__).resolve() != path: raise RuntimeError('DIFFERENT_SEARCH_HELPER_ALREADY_LOADED')  # 다른 폴더의 코드를 조용히 섞지 않아요.
            continue  # 같은 프로세스의 동일 위치는 재사용해요.
        spec = importlib.util.spec_from_file_location(name, path)  # helper 사이의 정상 한글 import를 준비해요.
        module = importlib.util.module_from_spec(spec); sys.modules[name] = module  # 이후 helper가 정확한 이 객체를 읽어요.
        try: spec.loader.exec_module(module)  # 모델·평가를 실행하지 않고 함수만 정의해요.
        except BaseException: sys.modules.pop(name, None); raise  # 실패한 반쪽 모듈을 남기지 않아요.
    sys.modules['개별내용_검색연결_v2'].attach_child_recovery(access)  # 기존 후보 보존·새 균형 후보의 개별내용 보강을 연결해요.
    if len(access.records) != 661 or len(access.chunks) != 1042 or len(access.guard.rows) != 19: raise ValueError('SEARCH_CORPUS_OR_POLICY_COUNT_CHANGED')  # 다른 자료 범위로 몰래 실행하지 않아요.
    return access, reranker  # 아직 고객 검색이나 점수 계산은 실행하지 않았어요.

class SearchRuntime:  # CPU 상태 확인과 명시된 실제 검색을 분리하는 도구예요.
    def __init__(self, project_root, logs_dir):  # 기본 생성 시 모델·검색을 적재하지 않아요.
        self.project_root, self.logs_dir = Path(project_root).resolve(), Path(logs_dir).resolve()  # 읽기 전용 자료와 쓰기 가능한 기록 위치예요.
        self.access, self.reranker, self.failure = None, None, None  # 모델 없는 상태를 명시적으로 유지해요.
        self._lock = threading.RLock()  # 검색 모듈의 공통 함수 교체를 순차 처리해요.
        value = os.environ.get('SEARCH_ENABLED', 'false').lower()  # 사용자가 명시한 실제 검색 설정이에요.
        if value not in {'true', 'false', '1', '0'}: raise ValueError('invalid_SEARCH_ENABLED')  # 설정 오타를 실제 모델 호출로 바꾸지 않아요.
        self.enabled = value in {'true', '1'}  # 기본값은 CPU 상태 확인만 제공해요.
    def initialize(self):  # 서버 startup에서 명시 설정이 있을 때만 실제 검색을 준비해요.
        if not self.enabled: return  # 기본 CPU 이미지에는 무거운 의존성이 없어도 동작해요.
        try: self.access, self.reranker = build_access(self.project_root, self.logs_dir / ('search_' + uuid.uuid4().hex))  # 과거 계산 기록과 분리된 새 위치를 사용해요.
        except Exception as error: self.failure = {'error_type': type(error).__name__, 'reason': str(error).split('\n', 1)[0][:300]}  # 초기화 실패를 검색 성공으로 바꾸지 않아요.
    def status(self):  # 모델 호출 없는 준비 상태를 반환해요.
        reasons = [] if self.access is not None else ['search_not_initialized' if self.enabled else 'real_search_disabled']  # disabled와 실패를 구분해요.
        if self.failure: reasons.append('real_search_initialization_failed')  # 오류 원형은 서버 상태에 별도로 보관해요.
        return {'artifact_version': VERSION, 'service': 'search', 'ready': self.access is not None, 'enabled': self.enabled, 'reasons': reasons, 'failure': copy.deepcopy(self.failure), 'embedding_model': {'id': EMBED_MODEL[0], 'revision': EMBED_MODEL[1], 'device': 'cpu'}, 'reranker_model': {'id': RERANK_MODEL[0], 'revision': RERANK_MODEL[1], 'device': 'cuda', 'dtype': 'bfloat16'}, 'fallback_enabled': False, 'new_retrieval_calls': getattr(self, 'calls', 0)}  # 실제 검색과 단순 상태 요청을 구분해요.
    def metadata(self):  # CPU에서도 상태·고정 모델 이름을 조회할 수 있어요.
        with self._lock:  # 실제 초기화와 metadata 읽기를 섞지 않아요.
            state = self.status()  # 준비되지 않은 상태도200 JSON으로 설명해요.
            if self.access is None: return {**state, 'metadata_complete': False, 'corpus_files_present': (self.project_root / LEGACY_RELATIVE / MANIFEST_RELATIVE).is_file()}  # 모델 없이 실제 검색 metadata 완성을 주장하지 않아요.
            access, legacy = self.access, self.project_root / LEGACY_RELATIVE  # 실제 검증을 통과한 자료만 앱에 전달해요.
            return {**state, 'metadata_complete': True, 'configuration': copy.deepcopy(access.configuration), 'source_chunks': copy.deepcopy(access.chunks), 'chunk_links': copy.deepcopy(access.links['chunk_links']), 'scope_registry': read_json(legacy / '참조자료/적용범위_원문연결_v1.json'), 'topic_catalog': read_json(legacy / '상담_설계/보류주제_분류목록_v1.json'), 'policy_rows': copy.deepcopy(access.guard.rows), 'record_guard_results': {rid: access.record_guard(record) for rid, record in access.records.items()}, 'record_hashes': {rid: canonical(record) for rid, record in access.records.items()}}  # 원문·조건·정책 전체 검사에 필요한 자료를 보존해요.
    def search(self, body):  # 실제 검색의 입력·시간·실패를 함께 기록하는 도구예요.
        allowed = {'query', 'profile', 'confirmed_state', 'top_k', 'query_context'}  # 기존 검색 입력 계약만 유지해요.
        if not isinstance(body, dict) or not {'query'} <= body.keys() or not body.keys() <= allowed: raise ValueError('exact_search_fields_required')  # 새 임의 조건 필드를 받아들이지 않아요.
        if not isinstance(body['query'], str) or not body['query'].strip(): raise ValueError('current_search_query_required')  # 빈 검색 입력을 실제 호출로 세지 않아요.
        submitted = time.perf_counter()  # 요청이 검색 잠금을 기다리는 시점부터 재요.
        with self._lock:  # 같은 검색 인스턴스의 원형 캐시와 연결을 보호해요.
            if self.access is None: raise SearchNotReady(self.status())  # 검색 미준비 상태에서 가짜 결과를 만들지 않아요.
            started = time.perf_counter()  # 잠금 대기와 실제 검색 구간을 나눠요.
            record_id = uuid.uuid4().hex  # 성공과 실패가 같은 실제 요청을 가리키는 식별번호예요.
            base = {'artifact_version': VERSION, 'kind': 'actual_search_http_request', 'request_id': record_id, 'request': copy.deepcopy(body), 'request_sha256': canonical(body), 'queue_wait_seconds': started - submitted}  # 현재 질문·조건·검색 입력의 지문을 보존해요.
            write_new(self.logs_dir / 'requests' / (record_id + '_attempt_v5.json'), {**base, 'status': 'attempt_prepared'})  # 중간에 서버가 종료되어도 시도 흔적이 남아요.
            try:  # 실제 검색 실패와8B 정리 실패를 함께 구분해요.
                try: result = self.access.search(**body)  # 동일 C13 검색·범위·자료를 한 번만 실행해요.
                finally: self.reranker.park()  # 현재 검색 프로세스의8B만 해제해요.
                self.calls = getattr(self, 'calls', 0) + 1  # 완료한 실제 검색 수만 증가시켜요.
                record = {**base, 'status': 'completed', 'result': copy.deepcopy(result), 'elapsed_seconds': time.perf_counter() - started, 'total_with_queue_seconds': time.perf_counter() - submitted}  # 검색·임베딩·리랭커와 대기 시간을 구분해요.
                write_new(self.logs_dir / 'requests' / (record_id + '_v5.json'), record)  # 실제 후보·조건·출처 결과를 보존해요.
                return result  # 기존 앱의 최종 근거·출처·상담 검사를 이어가요.
            except Exception as error:  # 실패 요청을 성공 통계에서 지우지 않고 따로 남겨요.
                record = {**base, 'status': 'failed', 'error_type': type(error).__name__, 'elapsed_seconds': time.perf_counter() - started, 'total_with_queue_seconds': time.perf_counter() - submitted, 'automatic_retry': False}  # 실패 내용에 비밀이 섞일 수 있는 예외 전문은 남기지 않아요.
                write_new(self.logs_dir / 'requests' / (record_id + '_failure_v5.json'), record)  # 실패 원형과 시간도 새 기록으로 보존해요.
                raise  # 원래의 HTTP 실패 처리 흐름을 유지해요.


