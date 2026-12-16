#@title 자유 대화 자료와 백엔드 연결 점검 v1
#@markdown GPU나 API 호출 없이 원문·검색·출처 연결과 두 백엔드의 세션 초기화를 점검합니다.
import os  # 실제 키나 모델 활성화 설정을 사용하지 않도록 분리합니다.
import sys  # 복원한 자료 경로만 원형 모듈 검색에 추가합니다.
from unittest.mock import patch  # HTTP 대신 실제 파일에서 읽은 메타정보만 전달합니다.

from prepare_runtime import BASE, prepare  # 새로 설치하거나 이미 복원한 자료의 지문을 재검사합니다.


def check():  # 별도 프로세스의 CPU 점검 전용 진입점입니다.
    if not __debug__:  # 원형의 assert 검사도 활성화해야 합니다.
        sys.exit("이 검사는 Python 최적화 옵션 -O 없이 실행해 주세요.")  # 검사 생략으로 인한 오판을 방지합니다.
    sys.dont_write_bytecode = True  # 읽기 전용 검색 자료에 캐시를 남기지 않습니다.
    root = prepare()  # 서비스 파일과 209개 실행 파일의 지문을 대조합니다.
    records = BASE.parent / "local/records"  # 원형 자료와 분리된 기본 기록 경로입니다.
    os.environ.update(  # 실제 사용자의 키와 추론 설정을 쓰지 않습니다.
        PROJECT_ROOT=str(root),  # 검증된 설치만 읽습니다.
        MFP_CORE_RUNTIME_PATH=str(BASE / "services/app/free_runtime_v3.py"),  # 원형 상담 런타임을 불러옵니다.
        MFP_BACKEND_DATA=str(records),  # 점검에 사용하는 세션 위치를 지정합니다.
        SEARCH_LOGS_DIR=str(records / "search"),  # 실제 검색을 수행하지 않습니다.
        MFP_GATEWAY_KEY=os.urandom(32).hex(),  # 프로세스가 종료되면 사라지는 내부 키입니다.
        SEARCH_ENABLED="false",  # 모델 가중치를 불러오지 않습니다.
        FREE_MODEL_CALLS_ENABLED="false",  # 유료·자체 추론을 모두 중지합니다.
        MFP_SOL_DAILY_USD="0",  # 점검 동안 비용 예약을 차단합니다.
        OPENAI_API_KEY="",  # 실제 API 키를 전달하지 않습니다.
    )  # 아래 모듈은 이 프로세스 내에서만 점검 설정으로 초기화됩니다.
    import free_backend_v2 as app  # 원본 웹앱의 두 자유 대화 경로를 준비합니다.
    from services.search import main_v5, runtime_v5  # 검색 서비스의 실제 설정을 재사용합니다.

    search = main_v5.runtime  # GPU 모델이 없는 상태에서 시작합니다.
    assert search.metadata()["corpus_files_present"] and not search.status()["ready"]  # 자료와 모델 준비를 구별합니다.
    legacy = root / runtime_v5.LEGACY_RELATIVE  # 실행 명세와 상담 정책이 들어 있는 위치입니다.
    for path in (legacy, legacy / "실행지원", legacy / "정보추출", legacy / "상담"):  # 서비스의 모듈 탐색 순서와 맞춥니다.
        sys.path.insert(0, str(path))  # 누락된 원형 모듈도 검출합니다.
    from 검색.c12_reference_graph_v1 import load_graph  # 참조 관계 자체의 지문을 확인합니다.
    from 검색.c13_scope_access_v1 import C13ScopeSearchAccess  # 검색 자료와 정책의 상호 참조를 검증합니다.

    view = runtime_v5.read_json(legacy / "핵심어역할자료/검색뷰_v2.json")  # 실제 검색 표현을 읽습니다.
    graph = load_graph(legacy / "참조자료/참조그래프_v2.json")  # 원문과 관련 절의 연결을 읽습니다.
    assert graph.graph["source_search_view_canonical_sha256"] == runtime_v5.canonical(view)  # 참조 대상과 검색 표현이 같은지 비교합니다.
    access = C13ScopeSearchAccess(  # GPU 임베딩·재정렬기 없이 원형 검색 자료만 검증합니다.
        runtime_v5.MANIFEST_RELATIVE, legacy, None, None, view,  # 원형 코드에서 BM25와 승인 자료를 읽습니다.
        reference_graph=graph,  # 검증한 참조 그래프를 연결합니다.
        scope_registry_path=legacy / "참조자료/적용범위_원문연결_v1.json",  # 조건별 적용 범위도 대조합니다.
    )  # 모델을 호출하는 search 함수는 실행하지 않습니다.
    assert (len(access.chunks), len(access.records), len(access.guard.rows)) == (1042, 661, 19)  # 배포본과 같은 자료 범위인지 확인합니다.
    with patch.object(search, "access", access):  # 로컬 원형에 한해 앱이 사용할 출처와 보호 조건을 계산합니다.
        metadata = search.metadata()  # 가상의 검색 결과나 고객 답변은 사용하지 않습니다.
    assert len(metadata["record_hashes"]) == len(metadata["record_guard_results"]) == 661  # 승인 기록 전부의 역참조를 확인합니다.

    def local_metadata(base, path, **kwargs):  # 접속 경로를 메모리로만 제한합니다.
        assert base == app.SEARCH_URL and path == "/metadata"  # 다른 네트워크 요청 시도는 검사 실패로 처리합니다.
        return metadata  # 원본 파일에서 계산한 메타정보를 넘깁니다.

    with patch.object(app.core, "_http", local_metadata):  # 네트워크 전송 없이 백엔드 조립을 점검합니다.
        for runtime in app.RUNTIMES.values():  # Sol과 27B의 두 경로를 각각 확인합니다.
            runtime.start_session(dict(product_model="L6490", client_device="복합기 본체", os_family="not_applicable", os_version="not_applicable", connection_method="not_applicable"))  # 질문 없이 기기 환경만 초기화합니다.
            runtime._connect()  # 출처, 정책, 프롬프트와 생성기 연결을 검증합니다.
            assert isinstance(runtime.service.backend.generator, app.ProviderGeneration)  # 웹앱의 실제 생성기인지 확인합니다.
    print("검증 완료 · 실행 자료 209개, 원문 1,042개, 승인 기록 661개, 보류 정책 19개, Sol·27B 세션 초기화")  # 검증한 범위를 요약합니다.
    print("GPU 검색과 모델 응답 품질, 외부 API 연결은 검사하지 않았습니다.")  # 오프라인 검사의 한계를 분명히 합니다.


if __name__ == "__main__":  # 직접 실행할 때만 호출합니다.
    check()  # 검증 오류 시 성공으로 종료하지 않습니다.
