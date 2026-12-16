#@title 복합기 검색 v5 실행 이미지
#@markdown 추론과 같은 GPU 환경에 검색 API와 그래프 조회 의존성을 설치합니다.
# Compose에서 지정한 이미지 해시를 받습니다.
ARG VLLM_IMAGE
# 추론과 동일한 PyTorch 및 Transformers를 사용합니다.
FROM ${VLLM_IMAGE}
# 읽기 전용 검색 코드를 연결할 작업 경로입니다.
WORKDIR /opt/service
# 기존 GPU 검색 이미지의 FastAPI, Uvicorn, LlamaIndex 버전을 사용합니다.
RUN python3 -m pip install --break-system-packages --no-cache-dir fastapi==0.163.1 uvicorn==0.54.0 llama-index-core==0.14.25
# 쓰기 금지 폴더에 바이트코드를 만들지 않고 즉시 로그를 표시합니다.
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PYTHONPATH=/opt/service
# 검색 프로세스를 실행합니다.
ENTRYPOINT ["python3", "-m", "uvicorn"]
# 컨테이너의 단일 검색 작업자가 8001번 포트로 요청을 받습니다.
CMD ["services.search.main_v5:api", "--host", "0.0.0.0", "--port", "8001", "--workers", "1"]
