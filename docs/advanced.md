# 고급 실행 · 설명서 추가와 직접 운영하는 모델 연결

**선택 상담은 [기본 실행](../README.md)만으로 이용할 수 있습니다.** OpenAI API를 이용한 자유 대화에는 본인의 키와 모델 접근 권한이 필요합니다. 아래 옵션은 독립적으로 선택할 수 있으며, Google Cloud 사용은 선택 사항입니다.

| 하고 싶은 일 | 준비할 것 | 읽을 부분 |
| --- | --- | --- |
| 선택 상담에서 해당 쪽을 읽고 자유 대화에서 본문까지 검색 | 한국어 PDF와 Python | 1 |
| 이미 운영하는 vLLM에 연결 | 서버 주소와 필요한 경우 서버 전용 키 | 2 |
| Google Cloud에서 직접 모델 실행 | 사용 권한이 있는 GPU VM과 SSH 연결 | 3 → 2 → 4 |

> 모델에 질문을 보낼 때는 기기 정보·질문·최근 대화 최대 6개 메시지와 검색된 근거가 선택한 서버에 전달됩니다. 직접 추가하는 자료는 사용 및 전송 권한을 먼저 확인하세요. 외부 전송이 곤란한 자료는 본인이 관리하는 로컬 환경에서만 사용하세요.

## 1. 선택 사항 · 한국어 설명서 본문 추가

1. [Epson 한국어 사용설명서](https://download4.epson.biz/sec_pubs/l6490_series/useg/ko/manual.pdf)를 직접 받아 다운로드 폴더에 `manual.pdf`로 저장합니다. **NPD6592-03 KO · 282쪽**을 지원합니다.
2. 실행 중인 상담 앱을 종료합니다. Node.js 22 이상과 Python 3.10 이상이 설치된 Windows에서 저장소 폴더를 열고 PowerShell을 실행합니다.
3. 다음 명령을 한 줄씩 실행합니다. PDF 경로는 실제 저장 위치에 맞춥니다.

```powershell
#@title 설명서에서 쪽별 텍스트 추출 · 최초 1회
#@markdown PDF의 SHA-256과 쪽수를 확인하고 local/manual.json에 검색용 본문을 저장합니다.
python -m venv .venv  # 설명서 변환 전용 Python 환경을 만듭니다.
.\.venv\Scripts\python.exe -m pip install pypdf fonttools  # PDF와 글꼴을 해석할 도구를 설치합니다.
.\.venv\Scripts\python.exe scripts/manual.py "$HOME\Downloads\manual.pdf"  # PDF를 읽고 282쪽의 한국어 본문을 확인합니다.
```

```powershell
#@title 쪽별 본문을 읽어 상담 앱 실행
#@markdown 현재 창에서 시작한 앱의 선택 상담 원문 보기와 자유 대화 검색에 설명서 본문을 추가합니다.
$env:MFP_MANUAL_JSON = (Resolve-Path .\local\manual.json).Path  # 변환 결과의 절대 경로를 전달합니다.
node server.cjs --open  # 기본 브라우저에서 로컬 상담 앱을 엽니다.
```

**추가한 자료 확인하기**

- **선택 상담** · 안내에 연결된 쪽의 텍스트를 내 PC에서 한 번에 최대 5쪽까지 확인합니다. 이때 모델 호출은 없습니다. 해당 쪽의 본문이 없으면 기존 안내를 유지합니다.
- **AI 자유 대화** · 로컬 검색 대상에 쪽별 본문을 추가합니다. 질문을 보내면 선택된 근거가 모델에 전달될 수 있습니다.

**자료 관리**

- 지문이 다르면 변환을 중지합니다. 다운로드한 원본의 판과 파일 형식을 확인하세요. 동일 경로에 다른 JSON이 있으면 그 파일을 먼저 별도로 보관합니다.
- PDF와 변환한 JSON은 개인 PC에서만 관리하고 저장소에 올리지 마세요. [텍스트 추출](https://pypdf.readthedocs.io/en/stable/user/extract-text.html) 과정에서 표의 열 순서나 기호가 달라질 수 있으니 수치와 주의사항은 원문과 대조하세요.
- 환경변수는 **앱을 시작한 터미널**에 설정합니다. 새 창을 열면 실행 전에 다시 지정하세요. vLLM도 함께 사용하려면 위의 마지막 실행 줄을 건너뛰고 같은 창에서 2단계를 진행하세요.

## 2. 준비된 vLLM 서버 연결

**Windows에서 내 PC의 8000번 포트로 연결하는 경우**　서버나 SSH 터널이 준비되면 `Start-vLLM.cmd`를 더블클릭하고 **AI 자유 대화 → 연결 대상 → 자체 호스팅 · vLLM**을 고르세요. 이 실행기는 `http://127.0.0.1:8000/v1`을 기본값으로 사용합니다. 이미 실행 중인 기본 앱은 먼저 종료하세요. 아래 PowerShell 예시는 주소를 직접 지정하거나 1단계 설명서를 함께 사용할 때 쓰면 됩니다.

앱은 [OpenAI 호환 모델 목록과 채팅 API](https://docs.vllm.ai/en/stable/getting_started/quickstart/) 및 [JSON 스키마 출력](https://docs.vllm.ai/en/stable/features/structured_outputs/)을 사용합니다. 서버에 채팅 템플릿이 있는 모델을 준비하세요.

```powershell
#@title 직접 준비한 모델 서버를 상담 앱에 연결
#@markdown 내 PC 또는 SSH 터널의 8000번 포트를 통해 모델에 접근합니다.
$env:MFP_VLLM_BASE_URL = "http://127.0.0.1:8000/v1"  # 모델 서버 주소를 지정합니다.
node server.cjs --open  # 내 PC에서 상담 앱을 시작합니다.
```

1. [로컬 앱](http://127.0.0.1:8787)에서 **AI 자유 대화 → 연결 대상 → 자체 호스팅 · vLLM**을 선택합니다. 인증이 필요하면 **해당 서버 전용 키**를 입력합니다. OpenAI 계정 키를 다른 서버에 입력하지 마세요.
2. 모델 이름은 서버가 제공하는 ID를 쓰거나 비워 둡니다. 비워 두면 목록의 첫 모델을 선택합니다. **모델 연결 확인**을 누르면 `GET /v1/models`로 목록을 조회합니다.
3. “A4 일반 용지를 카세트에 몇 장 넣을 수 있나요?”처럼 조건이 있는 질문을 보내 답변과 출처를 대조합니다. 모델 생성은 `POST /v1/chat/completions`를 사용합니다. 근거가 부족하면 설명서 위치나 추가 확인 안내만 나올 수 있습니다.

로컬 루프백 주소에만 HTTP가 허용됩니다. 다른 컴퓨터로 직접 연결할 때는 신뢰하는 HTTPS 주소를 사용하세요. 모델 서버 주소는 브라우저에서 입력받지 않고 앱을 시작할 때 고정합니다.

## 3. 선택 사항 · Google Cloud GPU VM에서 모델 실행

**유료 경로입니다.** 아래는 vLLM 공식 예제의 소형 모델로 연결을 확인하는 절차입니다. [원 프로젝트의 27B 실험](evaluation.md)에는 추가 학습 자료·가중치와 당시 서버 설정이 필요합니다. 상담 앱은 클라우드 자원을 자동으로 만들거나 종료하지 않습니다.

### VM 준비

- [ ] Compute Engine에서 사용 권한이 있는 Linux GPU VM을 준비합니다. 새 인스턴스가 필요하면 [GPU VM 구성](https://docs.cloud.google.com/compute/docs/gpus/create-vm-with-gpus)에서 지역·할당량·가격을 확인한 뒤 기종과 디스크를 선택합니다.
- [ ] [GPU 드라이버](https://docs.cloud.google.com/compute/docs/gpus/install-drivers-gpu), [uv](https://docs.astral.sh/uv/getting-started/installation/)와 패키지·모델을 받을 수 있는 네트워크를 준비합니다. 외부 IP가 없는 VM은 별도의 외부 통신 경로가 필요할 수 있습니다.
- [ ] [IAP를 통한 SSH 접속](https://docs.cloud.google.com/compute/docs/connect/ssh-using-iap) 권한과 방화벽 설정을 확인합니다. 모델 포트 8000과 상담 앱 포트 8787은 인터넷에 열지 않습니다.

### VM의 Linux 터미널 · 모델 실행

본인 전용 VM의 새 작업 폴더에서 진행합니다. 환경이 다르면 [vLLM GPU 설치 안내](https://docs.vllm.ai/en/stable/getting_started/installation/gpu/)를 확인하세요.

```bash
#@title GPU 확인과 vLLM 실행 · Linux VM
#@markdown 가상환경에서 예제 모델을 받아 VM 내부에서만 요청을 받습니다.
nvidia-smi  # GPU와 드라이버 상태를 확인합니다.
uv venv --python 3.12 --seed  # 모델 서버 전용 가상환경을 만듭니다.
source .venv/bin/activate  # 현재 터미널에서 가상환경을 활성화합니다.
uv pip install vllm --torch-backend=auto  # GPU 환경에 맞는 추론 서버를 설치합니다.
vllm serve Qwen/Qwen2.5-1.5B-Instruct --host 127.0.0.1 --port 8000  # 예제 모델을 루프백에만 연결합니다.
```

서버가 준비되면 이 터미널을 유지합니다. 여러 사용자가 접근하는 서버는 [vLLM 인증 설정](https://docs.vllm.ai/en/stable/getting_started/quickstart/)과 접근 통제를 먼저 적용하세요. 예제 모델의 한국어 상담 품질은 별도로 검증해야 합니다.

### 내 PC · SSH 터널 연결

[Google Cloud CLI](https://docs.cloud.google.com/sdk/docs/install-sdk)에 본인 계정으로 로그인합니다. 아래 대문자 자리표시자 세 개를 본인의 VM 이름·영역·프로젝트 ID로 바꿉니다. [포트 전달 옵션](https://docs.cloud.google.com/sdk/gcloud/reference/compute/ssh)을 사용하는 예시입니다.

```powershell
#@title 내 PC에서 VM으로 SSH 터널 연결
#@markdown 이 터미널을 열어 둔 동안 내 PC의 8000번 포트를 VM의 모델 서버로 전달합니다.
gcloud compute ssh VM_NAME --zone=ZONE --project=PROJECT_ID --tunnel-through-iap -- -N -L 127.0.0.1:8000:127.0.0.1:8000  # 로컬 포트만 사용합니다.
```

터널 창을 그대로 두고 **다른 PowerShell 창**에서 저장소 폴더로 이동해 2단계를 실행합니다. 앱과 자료는 내 PC에 두고 모델 요청만 터널로 전달합니다.

## 4. 종료 및 문제 해결

1. 상담 앱과 SSH 터널을 실행한 각 창에서 `Ctrl+C`를 누릅니다. VM에서 직접 시작한 vLLM도 종료합니다.
2. 클라우드를 썼다면 [Compute Engine에서 VM을 중지](https://docs.cloud.google.com/compute/docs/instances/stop-start-instance)하고 상태가 `TERMINATED`인지 확인합니다. **브라우저나 터널만 닫으면 VM은 계속 실행됩니다.**
3. 중지 상태에서도 디스크와 예약한 외부 IP 등에 요금이 남을 수 있습니다. [자원별 과금 기준](https://docs.cloud.google.com/compute/docs/instances/suspend-stop-reset-instances-overview)을 확인하고 필요한 자료를 보관한 뒤 본인의 불필요한 자원만 정리합니다.

| 증상 | 확인할 항목 |
| --- | --- |
| vLLM 연결 불가 | 환경변수를 지정한 창에서 앱을 다시 실행했는지, 터널과 서버가 모두 실행 중인지 확인 |
| 인증 또는 모델 오류 | 서버 전용 키와 모델 ID 확인. 기본 모델을 쓰려면 모델명 입력란 비우기 |
| 목록은 보이는데 답변 생성 실패 | 채팅 템플릿과 `response_format`의 `json_schema` 지원, 입력과 최대 출력 3,072토큰을 합친 문맥 길이 확인 |
| 로컬 8000번 포트 사용 중 | 터널의 첫 번째 8000과 앱의 `MFP_VLLM_BASE_URL` 포트를 함께 변경 |
