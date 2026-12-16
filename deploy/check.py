#@title 복합기 GPU 준비 상태 확인 v1
#@markdown GPU·실행 중인 모델·검색 준비 상태만 읽습니다. 상담 요청은 보내지 않습니다.
import json  # 응답에서 가중치와 검색 설정을 확인합니다.
import sys  # 확인할 서비스를 명령줄에서 받습니다.
from urllib.error import HTTPError  # 검색 초기화 실패 사유를 구분합니다.
from urllib.request import ProxyHandler, build_opener  # 로컬 서비스에 직접 접근합니다.

def read(path):  # 외부 프록시로 전달하지 않고 루프백에서 상태만 읽습니다.
    with build_opener(ProxyHandler({})).open("http://127.0.0.1:" + path, timeout=4) as response:  # 오랫동안 멈추지 않도록 시간 제한을 둡니다.
        return json.load(response)  # 서비스 상태 자료를 읽습니다.

def check(name):  # GPU 자체 검사와 두 서비스의 준비 상태 검사를 구분합니다.
    if name == "gpu":  # 컨테이너 내부의 모듈과 GPU를 확인합니다.
        import torch  # 호스트 Python에서는 설치할 필요가 없습니다.
        if not torch.cuda.is_available() or not torch.cuda.is_bf16_supported():  # CUDA와 BF16 사용 가능성을 확인합니다.
            raise SystemExit("CUDA 및 BF16이 필요합니다. 드라이버와 NVIDIA Container Toolkit을 확인하세요.")  # CPU로 실행하지 않습니다.
        device = torch.cuda.get_device_properties(0)  # 첫 GPU의 사양을 읽습니다.
        print(f"{device.name} · {device.total_memory / 2**30:.1f} GiB")  # 확인한 메모리 용량을 표시합니다.
        if device.total_memory < 90 * 2**30:  # 기존 GPU 공유 구성의 메모리 기준입니다.
            raise SystemExit("기존 실험의 90 GiB 메모리 확인 기준에 미달합니다.")  # 다운로드 전에 중단합니다.
    elif name == "inference":  # 실제 실행 모델과 앱의 요청 이름을 대조합니다.
        models = read("8000/v1/models")["data"]  # 모델 메타데이터만 읽습니다.
        if not any(row.get("id") == "Qwen/Qwen3.8-27B" and row.get("root") == "Qwen/Qwen3.8-27B-FP8" for row in models):  # 앱과 동일한 조건입니다.
            raise SystemExit("27B 모델 이름 또는 FP8 가중치가 다릅니다.")  # 잘못된 서버에 연결하지 않습니다.
        print("27B FP8 모델 준비 완료")  # 모델 목록 확인 결과입니다.
    elif name == "search":  # 단순 프로세스 생존과 검색 가능 상태를 구분합니다.
        state = read("8001/readyz")  # 두 검색 모델을 적재했는지 확인합니다.
        if not state.get("ready") or state.get("artifact_version") != "v5":  # 서비스 판과 준비 상태를 비교합니다.
            raise SystemExit("검색 v5 서비스가 준비되지 않았습니다.")  # 준비 전 실패를 성공으로 처리하지 않습니다.
        for field, model in [("embedding_model", "BAAI/bge-m3"), ("reranker_model", "Qwen/Qwen3-Reranker-8B")]:  # 두 모델의 식별자를 대조합니다.
            if state[field]["id"] != model:  # 다른 검색 도구로의 교체를 확인합니다.
                raise SystemExit("검색 모델을 확인하세요 · " + model)  # 어떤 모델이 다른지 표시합니다.
        print("검색 v5 준비 완료 · BGE-M3 + Qwen3 Reranker 8B")  # 사용 가능한 두 검색 도구를 표시합니다.
    else:  # 잘못 지정된 검사 이름을 거부합니다.
        raise SystemExit("gpu, inference, search 중 하나를 지정하세요.")  # 지원하는 명령을 안내합니다.

if __name__ == "__main__":  # 명령줄로 실행할 때만 검사합니다.
    try:  # 연결 중 상태와 설정 오류를 구분합니다.
        check(sys.argv[1])  # 지정한 한 가지 검사만 실행합니다.
    except HTTPError as error:  # 준비 실패로 검색 API가 반환한 내용을 표시합니다.
        if error.code == 503 and sys.argv[1] == "search":  # 초기화를 마쳤지만 검색 모델을 준비하지 못한 상태입니다.
            raise SystemExit("검색 초기화 실패 · " + str(json.load(error)["detail"]["failure"])) from None  # 원인을 확인할 수 있게 합니다.
        print(f"서비스 응답 대기 · HTTP {error.code}", file=sys.stderr)  # 재시도 가능 상태입니다.
        sys.exit(2)  # 실행 스크립트가 시작 중에만 재시도합니다.
    except OSError:  # 아직 HTTP 포트가 열리지 않았습니다.
        print("서비스 연결 대기 · " + sys.argv[1], file=sys.stderr)  # 터널 상태도 확인할 수 있습니다.
        sys.exit(2)  # 실행 스크립트에서 재시도 여부를 판단합니다.
