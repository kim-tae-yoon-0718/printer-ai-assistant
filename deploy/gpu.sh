#!/usr/bin/env bash
#@title 복합기 상담용 GPU 실행과 종료 v1
#@markdown up은 자료와 모델을 준비해 27B와 검색을 차례로 시작하고, check는 상태를 검사하며, down은 두 서비스를 종료합니다.
set -euo pipefail # 오류가 나면 설정을 임의로 바꾸지 않고 중단합니다.
cd "$(dirname "${BASH_SOURCE[0]}")/.." # 저장소 최상위 폴더를 기준으로 실행합니다.
printer_compose() { # 이 저장소의 Compose 파일을 선택합니다.
    docker compose -f deploy/compose.yaml "$@" # 명령줄 인자를 그대로 전달합니다.
} # 구성 파일 선택을 마칩니다.
printer_wait() { # 먼저 시작한 모델 적재가 끝난 뒤 다음 서비스를 시작합니다.
    local service="$1" deadline=$((SECONDS + 1500)) status # 서비스별 대기 상한은 25분입니다.
    while (( SECONDS < deadline )); do # 첫 실행 시 커널 컴파일 시간을 허용합니다.
        if python3 deploy/check.py "$service"; then # 모델 이름과 준비 상태를 확인합니다.
            return 0 # 검사가 성공하면 즉시 끝냅니다.
        else # 실패 종류를 확인합니다.
            status=$? # 설정 오류와 일시적인 연결 지연을 구분합니다.
        fi # 검사 결과를 보관했습니다.
        if [[ "$status" != 2 ]] || ! printer_compose ps --status running --services | grep -Fxq "$service"; then # 컨테이너가 종료되었거나 설정이 잘못되었습니다.
            return 1 # 같은 오류로 반복 실행하지 않습니다.
        fi # 서버가 실행 중인 경우에만 잠시 더 기다립니다.
        sleep 10 # 상태 검사 사이 간격을 둡니다.
    done # 최대 대기 시간에 도달했습니다.
    echo "$service 시작 시간 초과" >&2 # 실패한 서비스를 표시합니다.
    return 1 # 다음 서비스를 시작하지 않습니다.
} # 준비 대기 함수의 끝입니다.
case "${1:-}" in # 실행·검사·종료를 구분합니다.
    up) # GPU 호스트에서만 실행합니다.
        trap 'echo "준비 중단 · docker compose -f deploy/compose.yaml logs --tail 60 으로 확인하세요. VM은 자동 종료되지 않습니다." >&2' ERR # 사용자가 비용과 종료 상태를 확인할 수 있도록 합니다.
        printer_compose config --quiet # Compose 해석과 필수 키를 확인합니다.
        python3 full/prepare_runtime.py # 매뉴얼과 원본 검색 자료를 검증하고 복원합니다.
        printer_compose run --rm --no-deps -T -v "$PWD/deploy/check.py:/check.py:ro" --entrypoint python3 inference -B /check.py gpu # 추론 시작 전에 컨테이너의 GPU와 BF16을 검사합니다.
        printer_compose build search # 고정 이미지에 검색 의존성을 설치합니다.
        printer_compose run --rm --no-deps -T fetch # 공개 모델을 준비하고 서식을 대조합니다.
        printer_compose up -d inference # 검색보다 먼저 27B를 시작합니다.
        printer_wait inference # 첫 모델이 메모리 할당을 마칠 때까지 기다립니다.
        printer_compose up -d search # 두 번째 단계로 GPU 리랭커와 CPU 임베딩을 적재합니다.
        printer_wait search # 검색에 실제로 사용할 수 있는 상태인지 확인합니다.
        python3 deploy/check.py inference # 검색 적재 후에도 27B가 응답하는지 다시 확인합니다.
        ;; # 시작 절차를 마칩니다.
    check) # 이미 실행된 서비스를 검사합니다.
        python3 deploy/check.py inference # 생성 모델 정보를 확인합니다.
        python3 deploy/check.py search # 검색 모델 정보를 확인합니다.
        ;; # 검사만 마칩니다.
    down) # 이 프로젝트의 컨테이너만 종료합니다.
        printer_compose down # 가중치와 검색 기록은 보존합니다.
        echo "컨테이너 종료 완료 · GCP VM은 별도로 중지하세요." # 요금이 계속 발생할 수 있는 부분을 안내합니다.
        ;; # 종료 절차를 마칩니다.
    *) # 명령이 없으면 다운로드를 시작하지 않습니다.
        echo "사용법 · bash deploy/gpu.sh up | check | down" >&2 # 가능한 세 동작을 표시합니다.
        exit 1 # 도움말 출력 후 중단합니다.
        ;; # 인자 검사 종료입니다.
esac # 요청된 동작을 마칩니다.
