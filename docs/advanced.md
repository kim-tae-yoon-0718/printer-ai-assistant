# 전체 실행 가이드 · 선택 상담, Sol, 27B

**선택 상담만 이용할 때는 [기본 실행](../README.md)으로 충분합니다.** 아래 절차는 원래 상담 화면에서 자유 대화까지 사용해 보고 싶은 분을 위한 안내입니다. GCP에서 VM을 시작하면 준비 중에도 비용이 발생합니다. 실행을 마치거나 준비 도중 문제가 생기면 [종료 절차](#5-종료와-과금-확인)를 확인하세요.

| 준비할 곳 | 실행하는 기능 |
| --- | --- |
| 내 PC | 브라우저 화면, 선택 상담, 매뉴얼 근거 구성, 생성 요청과 답변 확인 |
| GPU VM | Sol과 27B가 공통으로 쓰는 매뉴얼 검색, 자체 호스팅 27B 추론 |
| OpenAI API | Sol을 선택한 경우의 답변 생성. 사용자 계정에 해당 모델 접근 권한과 API 결제 수단 필요 |

검색에는 BGE-M3와 GPU에서 실행되는 Qwen3 Reranker 8B를 사용합니다. **Sol도 원래 검색을 거치므로 API 키만으로는 전체 모드의 자유 대화를 이용할 수 없습니다.** 27B만 이용할 경우에는 OpenAI 키가 필요 없습니다.

## 1. GPU 환경 준비

이미 같은 검색 v5와 27B 서버가 가동 중이고 해당 서버에서 `127.0.0.1:8001`과 `127.0.0.1:8000`으로 접근할 수 있다면 [3단계](#3-pc와-vm-연결)부터 진행하세요. 호환되는 빈 GPU VM이 있다면 2단계부터 진행하세요.

새 VM을 만들 때는 아래 조건을 먼저 확인하세요.

1. Google Cloud 프로젝트의 결제, Compute Engine API, 대상 리전의 GPU 할당량과 가용 영역을 확인합니다. [GPU VM 생성 안내](https://docs.cloud.google.com/compute/docs/gpus/create-vm-with-gpus)를 따라 VM을 만듭니다.
2. 기준 환경은 [G4의 g4-standard-48](https://docs.cloud.google.com/compute/docs/gpus/)입니다. NVIDIA RTX PRO 6000 Blackwell 96GB 한 장을 27B와 8B가 공유합니다. 아래 스크립트는 첫 GPU의 메모리가 90GiB 이상이고 CUDA와 BF16을 지원하는지 확인합니다. 다른 GPU의 호환성은 별도 확인이 필요합니다.
3. Linux x86-64, Python 3.10 이상, Git, CUDA 13을 지원하는 NVIDIA 드라이버, Docker Engine, [Docker Compose 2.30 이상](https://docs.docker.com/reference/compose-file/services/#gpus), [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html)을 준비합니다. Docker가 사용하는 디스크는 모델과 이미지, 빌드 캐시를 고려해 250GB 이상을 권장합니다. 실제 사용량은 환경에 따라 달라집니다.
4. VM에서 GitHub, Docker Hub, PyPI, Hugging Face에 접속할 수 있어야 합니다. 외부 IP가 없는 VM은 Cloud NAT 등 외부로 나가는 경로를 준비하세요. SSH 접속에는 [IAP 터널](https://docs.cloud.google.com/iap/docs/using-tcp-forwarding)을 권장합니다. IAP 권한과 VM 로그인 권한을 설정하고, 대상 VM의 TCP 22에 IAP 대역에서 접근할 수 있게 구성합니다. **8000·8001번 포트는 인터넷에 열지 마세요.**

PC에 Google Cloud CLI를 설치한 뒤 아래 명령에서 `VM_NAME`, `PROJECT_ID`, `ZONE`을 실제 값으로 교체합니다. 계정 인증과 처음 접속하는 서버의 호스트 키는 직접 확인하세요.

```powershell
#@title PC에서 GPU VM 접속
#@markdown Google 계정으로 인증한 뒤 VM 터미널을 엽니다.
gcloud auth login # Google Cloud를 사용할 계정에 로그인합니다.
gcloud compute ssh VM_NAME --project=PROJECT_ID --zone=ZONE --tunnel-through-iap # VM 셸에 접속합니다.
```

## 2. VM에서 서비스 시작

아래 명령은 **VM의 Linux 터미널**에서 실행합니다. PC와 VM에는 같은 저장소의 같은 버전을 사용하세요. 저장소가 비공개라면 접근 권한이 있는 계정으로 복제하거나 PC에서 내려받은 동일 버전의 소스 묶음을 VM으로 옮깁니다. OpenAI 키나 개인 인증 파일을 복사할 필요는 없습니다.

```bash
#@title VM에서 복합기 GPU 서비스 준비
#@markdown 모델을 내려받고 27B와 매뉴얼 검색을 차례로 시작합니다.
nvidia-smi # 인식된 GPU와 사용 중인 메모리를 확인합니다.
docker compose version # Compose 지원 버전을 확인합니다.
git clone https://github.com/kim-tae-yoon-0718/printer-ai-assistant.git # 공개 저장소의 실행 파일과 상담 자료를 받습니다.
cd printer-ai-assistant # 저장소 폴더로 이동합니다.
bash deploy/gpu.sh up # 실행 자료 복원부터 서비스 준비 확인까지 진행합니다.
```

최초 실행에는 이미지와 모델 수십 GB를 다운로드합니다. 다운로드가 끝나면 서비스별로 최대 25분간 준비 상태를 확인합니다. 다음 두 메시지가 모두 보이면 연결할 수 있습니다.

- `27B FP8 모델 준비 완료`
- `검색 v5 준비 완료 · BGE-M3 + Qwen3 Reranker 8B`

`up`은 [실행 자료 복원 스크립트](../full/prepare_runtime.py)로 매뉴얼을 포함한 209개 자료를 검증하고 [고정된 모델 파일](../deploy/fetch.py)을 Docker 볼륨에 저장합니다. 이어서 [Compose 설정](../deploy/compose.yaml)에 따라 Qwen3.8-27B-FP8에 원본 27B 토크나이저와 채팅 서식, MTP 3토큰을 적용하고 검색 v5를 시작합니다. 원래의 단일 사용자 설정을 따르며 비교 실험에서 사용한 별도 LoRA 어댑터는 적용하지 않습니다.

## 3. PC와 VM 연결

**PC의 새 터미널**에서 아래 명령을 실행합니다. [SSH 포트 전달](https://docs.cloud.google.com/sdk/gcloud/reference/compute/ssh)을 유지해야 하므로 상담이 끝날 때까지 창을 열어 둡니다. 연결된 뒤 터미널에 새 입력 줄이 뜨지 않아도 정상입니다.

```powershell
#@title PC의 두 포트를 GPU VM에 연결
#@markdown 8001번은 매뉴얼 검색, 8000번은 27B 추론으로 연결합니다.
gcloud compute ssh VM_NAME --project=PROJECT_ID --zone=ZONE --tunnel-through-iap -- -N -L 127.0.0.1:8001:127.0.0.1:8001 -L 127.0.0.1:8000:127.0.0.1:8000 # 두 로컬 포트만 전달합니다.
```

다른 터미널에서 PC의 저장소 폴더로 이동한 뒤 아래 명령으로 확인할 수 있습니다. 두 검사 모두 모델에 질문을 보내지 않습니다.

```powershell
#@title PC에서 터널과 서비스 상태 확인
#@markdown 동일한 27B FP8 모델과 검색 v5가 준비되었는지 검사합니다.
python deploy/check.py inference # 모델 이름과 실제 가중치를 확인합니다.
python deploy/check.py search # 검색 서비스의 준비 상태를 확인합니다.
```

## 4. PC에서 상담 시작

PC에는 Node.js 24와 Python 3.10 이상을 준비합니다. Windows에서는 Python 설치 시 PATH에 추가하고, 압축을 푼 저장소의 `Start-Full.cmd`를 실행합니다. Sol을 사용할 경우 PC의 입력창에 본인 API 키와 일일 사용 한도를 입력합니다. 키를 저장소나 VM에 적지 마세요. 먼저 선택 상담을 열어 보고, 자유 대화에서 27B 또는 Sol을 선택해 설명서 출처와 답변이 함께 표시되는지 확인합니다. 개인 정보가 없는 예시로 테스트하세요. Sol 이용 시 질문과 관련 매뉴얼 근거가 OpenAI에 전송되고, VM 검색 로그에도 요청 내용이 남을 수 있습니다.

첫 실행은 전용 환경에 패키지를 설치하고 자료를 복원합니다. Windows에서 긴 경로 오류가 발생하면 저장소를 짧은 경로에 풀어 주세요. macOS와 Linux에서는 저장소 폴더에서 다음 명령을 실행합니다.

~~~bash
#@title 로컬 앱과 자유 대화 실행
#@markdown 실제 모델은 GPU 서비스에 연결하며 Sol 키는 터미널에서만 입력합니다.
python3 -B -X utf8 scripts/start_full.py  # Windows 실행기와 동일한 로컬 서버를 엽니다.
~~~

- **27B만 이용** · 키 입력에서 Enter를 누르거나 실행 명령에 --no-sol을 추가합니다.
- **Sol 한도** · 일일 한도는 UTC 기준이며 앱에서 예상 비용을 먼저 확보합니다. 남은 금액이 적으면 질문 전송이 거절될 수 있습니다. 실제 청구 금액은 제공자의 사용량에서 확인합니다.
- **기록 위치** · 로컬 실행 기록과 일일 한도 장부는 local/records에 남습니다. 같은 날 앱을 다시 열어도 이용액이 이어집니다. 이 폴더와 GPU 로그는 공유하지 마세요.
- **연결** · 내 PC에서 웹앱은 8787, 로컬 백엔드는 8090을 사용합니다. 앱을 닫을 때는 실행 창에서 Ctrl+C를 누릅니다.

**재현 범위**는 화면과 상담 자료, 검색 및 생성 경로입니다. CPU 앱은 PC에서 실행하며 서버의 인프라 배치, 별도의 학습·평가 작업까지 복제하지 않습니다. 같은 설정이어도 생성 문장, 응답 시간, 비용과 과거 평가 점수가 일치한다고 보장할 수 없습니다.

## 5. 종료와 과금 확인

1. PC의 앱과 터널 창에서 각각 `Ctrl+C`를 누릅니다.
2. VM에서 아래 명령으로 컨테이너를 정지합니다. 모델 캐시와 검색 기록은 Docker 볼륨에 남습니다.
3. **GCP VM도 별도로 중지**합니다. 앱이나 컨테이너만 닫으면 GPU VM 요금이 계속 발생할 수 있습니다.

```bash
#@title VM에서 복합기 컨테이너 종료
#@markdown 저장소 폴더에서 실행해 현재 프로젝트의 두 서비스만 종료합니다.
bash deploy/gpu.sh down # 모델 캐시와 검색 로그는 보존합니다.
```

```powershell
#@title PC에서 GCP 인스턴스 정지와 상태 확인
#@markdown 본인이 이 작업용으로 만든 VM을 중지하고 종료 상태를 확인합니다.
gcloud compute instances stop VM_NAME --project=PROJECT_ID --zone=ZONE # VM 전체를 중지합니다.
gcloud compute instances describe VM_NAME --project=PROJECT_ID --zone=ZONE --format="value(status)" # TERMINATED 상태를 확인합니다.
```

[VM 중지 후에도](https://docs.cloud.google.com/compute/docs/instances/stop-start-instance) 영구 디스크나 예약한 IP 등은 별도로 과금될 수 있습니다. 계속 사용할 리소스인지 확인하세요. 공유 서버를 사용할 때는 다른 사람의 서비스가 실행 중인 VM을 임의로 중지하지 마세요.

## 문제가 생기면

| 증상 | 확인할 항목 |
| --- | --- |
| 이미지나 모델을 받지 못함 | VM의 외부 통신과 디스크 여유, 고정 판의 공개 여부를 확인한 뒤 같은 `up` 명령으로 재시도 |
| GPU 인식 실패 또는 메모리 부족 | `nvidia-smi`, Docker GPU 연결, 다른 프로세스의 GPU 점유 확인 |
| 검색 준비 실패 | VM에서 `bash deploy/gpu.sh check`로 오류 확인. 앱과 VM의 자료 버전 대조 |
| VM에서는 정상이지만 PC에서 실패 | 터널 유지 여부, IAP 권한, 로컬 8000·8001번 포트 충돌 확인 |
| Sol만 실패 | PC에서 키, 해당 모델 사용 권한, 사용 한도 확인 |
| 시작 도중 중단됨 | 아래 명령으로 상태와 원인을 확인한 뒤 재시작하거나 5단계에 따라 종료 |

```bash
#@title VM에서 복합기 서비스 상태 확인
#@markdown 실행 중인 서비스와 시작 로그를 확인합니다. 로그 원문은 외부에 공유하지 마세요.
docker compose -f deploy/compose.yaml ps -a # 중단된 컨테이너까지 확인합니다.
docker compose -f deploy/compose.yaml logs --tail 60 # 최근 시작 오류를 확인합니다.
```
