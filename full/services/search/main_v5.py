#@title 모델 없이도 상태 확인이 가능한 GCP 검색 계측 API v5
#@markdown CPU에서 상태·메타정보를 제공하고, 실제 검색이 준비되지 않으면 검색 요청에503을 반환한다.
from contextlib import asynccontextmanager  # 서버의 명시 startup 준비만 연결하는 도구예요.
import os  # 운영자가 지정한 읽기 전용 자료·로그 위치를 읽는 도구예요.
from fastapi import FastAPI, HTTPException  # 검색·상태 API와 정직한 HTTP 오류를 제공하는 도구예요.
from services.search.runtime_v5 import SearchRuntime, SearchNotReady  # 현재 검색 정책과 준비 상태를 연결하는 도구예요.
runtime = SearchRuntime(os.environ.get('PROJECT_ROOT', '/runtime/project'), os.environ.get('SEARCH_LOGS_DIR', '/runtime/logs/search'))  # 기본 상태에서는 모델을 적재하지 않아요.

@asynccontextmanager  # 요청 이전의 명시 준비 단계를 정의해요.
async def lifespan(api):  # 앱 시작과 종료의 검색 수명만 관리해요.
    runtime.initialize()  # SEARCH_ENABLED=true인 경우에만 실제 초기화를 시도해요.
    yield  # 준비 여부와 관계없이 CPU 상태 API는 제공해요.

api = FastAPI(title='복합기 공통 검색 API', version='1', lifespan=lifespan)  # 컨테이너 내부 검색 API를 만들어요.

@api.get('/healthz')  # 모델이 없어도 확인할 수 있는 생존 상태 경로예요.
def healthz():  # 검색 실행이나 GPU 계산을 하지 않아요.
    return {'artifact_version': 'v1', 'service': 'search', 'status': 'alive', 'ready': runtime.status()['ready']}  # 생존과 실제 준비 완료를 구분해요.

@api.get('/readyz')  # 실제 검색 가능 여부를 확인하는 경로예요.
def readyz():  # 준비되지 않은 상태를200 성공으로 표시하지 않아요.
    state = runtime.status()  # 현재 준비 상태만 읽어요.
    if not state['ready']: raise HTTPException(status_code=503, detail=state)  # 모델·자료가 없으면 명시503을 반환해요.
    return state  # 실제 연결된 검색만 준비 완료예요.

@api.get('/metadata')  # CPU에서도 현재 상태·모델 고정값을 읽는 경로예요.
def metadata():  # 준비된 경우에는 앱의 출처·범위 검사 자료도 제공해요.
    return runtime.metadata()  # 실제 고객 답변이나 과거 생성 출력을 반환하지 않아요.

@api.post('/search')  # 앱 컨테이너가 현재 질문을 제출하는 경로예요.
def search(body: dict):  # 내부 HTTP 요청은 기존 검색 메서드로 연결해요.
    try: return runtime.search(body)  # 검색이 비활성일 때 가짜 근거를 반환하지 않아요.
    except SearchNotReady as error: raise HTTPException(status_code=503, detail=error.detail) from None  # 실제 미연결을 정확히 표시해요.
    except ValueError as error: raise HTTPException(status_code=422, detail=str(error)) from None  # 잘못된 현재 입력을 모델 실행 실패와 구분해요.
