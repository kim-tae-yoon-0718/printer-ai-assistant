#@title 검색 모델과 27B FP8 실행 자료 준비 v1
#@markdown 공개 모델의 고정 판을 캐시에 저장하고 파일 누락과 토크나이저·대화 서식 차이를 확인합니다.
import hashlib  # 파일 내용의 지문을 계산합니다.
import json  # 여러 조각으로 나뉜 가중치 목록을 읽습니다.
from pathlib import Path  # 모델 캐시 경로를 다룹니다.
from huggingface_hub import snapshot_download  # 지정한 커밋의 공개 파일만 내려받습니다.

config = ["*.json", "*.jinja", "*.model", "*.tiktoken", "*.txt", "*.py", "tokenizer.*", "vocab.*"]  # 설정과 토크나이저 구성 파일입니다.

def download(model, revision, weights=None):  # 모델 하나의 파일을 확인합니다.
    print(f"준비 중 · {model} @ {revision}", flush=True)  # 오래 걸리는 모델의 진행 상황입니다.
    files = config + ([weights] if weights else [])  # 원본 27B는 토크나이저와 설정만 준비합니다.
    directory = Path(snapshot_download(model, revision=revision, token=False, cache_dir="/model-cache/hub", allow_patterns=files, max_workers=4))  # 공개 파일만 캐시에 저장합니다.
    if directory.name != revision or not (directory / "config.json").is_file():  # 설정이 없거나 다른 판이면 중단합니다.
        raise RuntimeError(f"{model} · 고정 판과 설정을 확인하세요.")  # 잘못된 모델로 실행하지 않습니다.
    if weights and not any(directory.glob(weights)):  # 설정 파일만 내려받은 경우를 찾습니다.
        raise RuntimeError(f"{model} · 가중치 다운로드가 필요합니다.")  # 가중치 누락을 알립니다.
    index = directory / "model.safetensors.index.json"  # 분할된 모델의 모든 조각을 확인합니다.
    if weights and index.is_file():  # 조각으로 나뉜 경우에만 검사합니다.
        shards = set(json.loads(index.read_text(encoding="utf-8"))["weight_map"].values())  # 필요한 파일명만 추립니다.
        if not shards or not all((directory / name).is_file() for name in shards):  # 한 조각이라도 누락되면 실패합니다.
            raise RuntimeError(f"{model} · 가중치 파일 일부가 없습니다.")  # 다운로드 재실행이 필요합니다.
    return directory  # 템플릿 대조에 사용합니다.

download("BAAI/bge-m3", "5617a9f61b028005a4858fdac845db406aefb181", "pytorch_model.bin")  # CPU에서 질의를 임베딩합니다.
download("Qwen/Qwen3-Reranker-8B", "77d193c791ed757ca307ee72715aa132723da912", "*.safetensors")  # GPU에서 검색 후보를 재정렬합니다.
base = download("Qwen/Qwen3.8-27B", "1d4bf0f2ff6012fd82039f2fa52739d0dd7c60c0")  # 원본 27B의 토크나이저와 채팅 서식을 준비합니다.
fp8 = download("Qwen/Qwen3.8-27B-FP8", "c3a462cc3d38cf351f3b26cbd763469eeb74ef81", "*.safetensors")  # 실제 서빙에 사용할 FP8 모델입니다.
for name in ("tokenizer.json", "chat_template.jinja"):  # 원래 실험과 동일한 두 파일을 비교합니다.
    if hashlib.sha256((base / name).read_bytes()).digest() != hashlib.sha256((fp8 / name).read_bytes()).digest():  # 원본과 FP8 사이의 차이를 감지합니다.
        raise RuntimeError(f"원본과 FP8의 {name} 파일이 다릅니다.")  # 예상 밖의 차이는 자동 대체하지 않습니다.
print("모델 파일 확인 완료")  # 서버 준비와 파일 준비를 구분합니다.
