#@title 복합기 케어 완전 구현 모드
#@markdown 전용 Python 환경과 원본 자료를 준비하고 로컬 백엔드와 앱을 엽니다. 클라우드 자원은 생성하지 않습니다.
import argparse  # 설치 검사와 실제 실행을 구분합니다.
import getpass  # 키를 화면에 표시하지 않고 입력받습니다.
import hashlib  # 의존성 변경 시에만 다시 설치합니다.
import json  # 백엔드의 준비 결과를 확인합니다.
import os  # 각 자식 프로세스에 필요한 환경을 따로 전달합니다.
import secrets  # 매번 새로운 내부 연결 키를 만듭니다.
import socket  # 앱과 백엔드 포트의 충돌을 확인합니다.
import subprocess  # 설치와 두 로컬 서버의 수명을 관리합니다.
import sys  # 실행 중인 Python의 경로를 확인합니다.
import time  # 서버 시작을 기다리는 시간을 제한합니다.
import urllib.request  # 로컬 상태만 점검합니다.
from decimal import Decimal, InvalidOperation  # 사용자가 입력한 달러 금액을 검사합니다.
from pathlib import Path  # 압축을 해제한 위치에서 파일을 찾습니다.

ROOT = Path(__file__).resolve().parents[1]  # 저장소가 있는 폴더입니다.
ENV = ROOT / 'local' / 'venv'  # 프로젝트 밖의 Python 환경을 바꾸지 않습니다.
PYTHON = ENV / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')  # 운영체제별 실행 파일입니다.
REQ = ROOT / 'full' / 'requirements.txt'  # 설치할 패키지 목록입니다.
CLEAN = {k: v for k, v in os.environ.items() if not k.upper().startswith(('MFP_', 'OPENAI_', 'VLLM_', 'FREE_MODEL_', 'SEARCH_', 'PROJECT_ROOT', 'PYTHONPATH', 'PYTHONHOME'))}  # 다른 앱의 모델 설정이나 키를 상속하지 않습니다.
CLEAN.update(PYTHONUTF8='1', PYTHONDONTWRITEBYTECODE='1', NO_PROXY='127.0.0.1,localhost')  # 한글 경로를 읽고 내부 요청은 로컬로 보냅니다.

def prepare(check):  # 가상환경과 서비스 자료를 준비합니다.
    if not PYTHON.is_file():  # 처음 실행할 때만 가상환경을 만듭니다.
        subprocess.run([sys.executable, '-m', 'venv', str(ENV)], check=True, env=CLEAN)  # 프로젝트 전용 경로를 사용합니다.
    stamp = ENV / 'requirements.sha256'  # 정상적으로 설치한 의존성 목록의 지문입니다.
    digest = hashlib.sha256(REQ.read_bytes()).hexdigest()  # 배포된 목록의 현재 지문입니다.
    if not stamp.is_file() or stamp.read_text('ascii') != digest:  # 목록이 바뀌었거나 설치가 중단되었다면 다시 설치합니다.
        subprocess.run([str(PYTHON), '-X', 'utf8', '-m', 'pip', 'install', '--disable-pip-version-check', '-r', str(REQ)], check=True, env=CLEAN)  # 한글 주석이 있는 목록도 읽습니다.
        stamp.write_text(digest, 'ascii')  # 설치가 완료된 뒤에만 지문을 기록합니다.
    task = 'check_offline.py' if check else 'prepare_runtime.py'  # 검사 모드에서는 연결 관계까지 검증합니다.
    subprocess.run([str(PYTHON), '-B', str(ROOT / 'full' / task)], cwd=ROOT, check=True, env=CLEAN)  # 원본과 맞지 않는 자료로는 시작하지 않습니다.

def credentials(no_sol):  # Sol을 사용하지 않으면 키 입력을 생략합니다.
    if no_sol:  # 27B 전용 또는 로컬 연결 테스트입니다.
        return '', '0'  # 외부 API 사용을 막습니다.
    key = os.environ.get('OPENAI_API_KEY', '').strip()  # 미리 설정한 키가 있으면 재입력하지 않습니다.
    if not key:  # 키가 없으면 콘솔에서만 묻습니다.
        if not sys.stdin.isatty():  # 입력 내용을 숨길 수 없는 실행 환경입니다.
            raise SystemExit('대화형 터미널에서 실행하거나 --no-sol 옵션을 사용하세요.')  # 평문 입력을 방지합니다.
        key = getpass.getpass('Sol용 OpenAI API 키 (생략하려면 Enter) > ').strip()  # 키를 파일에 기록하지 않습니다.
    if not key:  # 키 없이도 자체 호스팅 모델을 연결할 수 있습니다.
        return '', '0'  # Sol만 닫아 둡니다.
    amount = os.environ.get('MFP_SOL_DAILY_USD', '').strip() or input('Sol 일일 사용 한도 (USD, 0이면 끄기) > ').strip()  # 사용자가 금액을 정합니다.
    try:  # 금액을 검사합니다.
        limit = Decimal(amount)  # 부동 소수점 반올림을 피합니다.
        if not limit.is_finite() or limit < 0:  # 음수와 무한대 등은 허용하지 않습니다.
            raise InvalidOperation  # 잘못된 금액 처리를 통일합니다.
    except InvalidOperation:  # 빈 입력도 지출 동의로 처리하지 않습니다.
        raise SystemExit('사용 한도에 0 이상의 숫자를 입력하세요.') from None  # 실행을 중단합니다.
    return (key, str(limit)) if limit else ('', '0')  # 키와 한도는 백엔드에만 전달합니다.

def wait_for_backend(process, token):  # 연결된 서버가 실제 상담 백엔드인지 확인합니다.
    request = urllib.request.Request('http://127.0.0.1:8090/api/status', headers={'X-MFP-Gateway-Key': token})  # 내부 세션 키로 인증합니다.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))  # 상태 조회는 외부 프록시를 거치지 않습니다.
    deadline = time.monotonic() + 65  # 무한 대기를 막습니다.
    while process.poll() is None and time.monotonic() < deadline:  # 초기화가 끝날 때까지 확인합니다.
        try:  # 아직 포트가 열리지 않은 경우가 있습니다.
            with opener.open(request, timeout=10) as reply:  # 모델 답변은 요청하지 않습니다.
                models = json.load(reply)['free']  # 준비된 서버 목록만 읽습니다.
            for name in ('openai', 'vllm'):  # 두 경로를 별도로 안내합니다.
                print(name, '연결 준비 완료' if models[name]['ready'] else models[name].get('reason', '준비 중'), flush=True)  # 사용자에게 상태를 알립니다.
            return  # 모델이 꺼져 있어도 선택 상담은 엽니다.
        except OSError:  # 서비스가 아직 시작되지 않았을 수 있습니다.
            time.sleep(0.5)  # 재시도 간격입니다.
    raise SystemExit('백엔드가 준비되지 않았습니다. 8090 포트와 설치 기록을 확인하세요.')  # 다른 프로그램과 연결하지 않습니다.

def run(args):  # 두 로컬 서버를 한 명령으로 관리합니다.
    print('상담 자료와 실행 환경을 확인합니다.', flush=True)  # 첫 설치 중임을 알립니다.
    prepare(args.check)  # 키를 입력받기 전에 먼저 설치를 끝냅니다.
    if args.check:  # 오프라인 검사만 요청한 경우입니다.
        return  # 브라우저와 실제 모델을 열지 않습니다.
    for port in (8090, 8787):  # 다른 프로그램이 쓰는 포트는 사용하지 않습니다.
        with socket.socket() as probe:  # 검사 직후 포트를 반환합니다.
            try:  # 로컬 주소만 확인합니다.
                probe.bind(('127.0.0.1', port))  # 이 PC에서 사용 가능한지 검사합니다.
            except OSError:  # 사용 중인 프로그램은 중지하지 않습니다.
                raise SystemExit(f'{port} 포트 사용 중입니다. 기존 앱 종료 후 다시 시도하세요.') from None  # 중복 실행을 안내합니다.
    key, limit = credentials(args.no_sol)  # 실행자가 사용할 모델을 결정합니다.
    session = dict(CLEAN, MFP_GATEWAY_KEY=secrets.token_hex(32), MFP_QWEN_DISABLED=os.environ.get('MFP_QWEN_DISABLED', 'false'))  # 한 번의 실행에서만 공유합니다.
    api_env = dict(session, OPENAI_API_KEY=key, MFP_SOL_DAILY_USD=limit, FREE_MODEL_CALLS_ENABLED='true', SEARCH_URL='http://127.0.0.1:8001', VLLM_BASE_URL='http://127.0.0.1:8000/v1')  # 키는 Python 백엔드 전용입니다.
    ui_env = dict(session, MFP_MODE='full', MFP_FREE_BACKEND_URL='http://127.0.0.1:8090')  # 프런트 서버에는 API 키를 전달하지 않습니다.
    children = []  # 이번 실행에서 시작한 프로세스만 관리합니다.
    try:  # 어느 단계에서 종료해도 서버를 정리합니다.
        api = subprocess.Popen([str(PYTHON), '-B', '-m', 'uvicorn', 'full.free_backend_v2:api', '--host', '127.0.0.1', '--port', '8090', '--no-access-log'], env=api_env, cwd=ROOT)  # 로컬 상담 백엔드를 엽니다.
        children.append(api)  # 먼저 열린 서버를 기록합니다.
        wait_for_backend(api, session['MFP_GATEWAY_KEY'])  # 앱 연결 전에 상태를 점검합니다.
        command = ['node', 'server.cjs', '--full'] + ([] if args.no_open else ['--open'])  # 브라우저 자동 열기를 선택합니다.
        ui = subprocess.Popen(command, cwd=ROOT, env=ui_env)  # 웹앱을 시작합니다.
        children.append(ui)  # 정리할 서버에 추가합니다.
        while ui.poll() is None and api.poll() is None:  # 어느 한 서버가 종료되면 나머지도 종료합니다.
            time.sleep(0.4)  # 대기 중 불필요한 CPU 사용을 줄입니다.
        if ui.returncode or api.returncode:  # 비정상 종료를 알립니다.
            raise SystemExit('서버 실행 기록을 확인하세요.')  # 오류를 숨기지 않습니다.
    finally:  # Ctrl+C도 처리합니다.
        for child in reversed(children):  # 웹앱부터 종료합니다.
            if child.poll() is None:  # 이미 종료한 프로세스는 건너뜁니다.
                child.terminate()  # 현재 실행에서 시작한 로컬 서버만 종료합니다.
                try:  # 애플리케이션 종료를 기다립니다.
                    child.wait(timeout=8)  # 종료 대기 상한입니다.
                except subprocess.TimeoutExpired:  # 종료되지 않은 자식 프로세스만 정리합니다.
                    child.kill()  # 실행 중이던 로컬 프로세스를 정리합니다.
                    child.wait()  # 정리 완료를 확인합니다.
        print('로컬 앱이 종료됐습니다. GPU VM은 별도로 중지하세요.')  # 클라우드 자원의 수명을 구분합니다.

if __name__ == '__main__':  # 이 파일을 직접 실행할 때만 시작합니다.
    parser = argparse.ArgumentParser(description='복합기 케어 완전 구현 모드')  # 명령행 도움말을 제공합니다.
    parser.add_argument('--check', action='store_true', help='설치 및 오프라인 검사만 수행')  # 유료 요청 없이 확인합니다.
    parser.add_argument('--no-open', action='store_true', help='브라우저 자동 열기 생략')  # 터미널에서만 실행합니다.
    parser.add_argument('--no-sol', action='store_true', help='Sol 키 입력과 API 사용 끄기')  # 27B만 사용할 때 선택합니다.
    try:  # 사용자가 종료한 경우 긴 오류를 출력하지 않습니다.
        run(parser.parse_args())  # 지정한 모드로 실행합니다.
    except KeyboardInterrupt:  # 키 입력 중에도 안전하게 중단합니다.
        pass  # 서버가 있다면 위의 정리 절차가 실행됩니다.
