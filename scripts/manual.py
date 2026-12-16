#@title Epson L6490·L6460 한국어 매뉴얼의 쪽별 본문 추출 v1
#@markdown 사용자가 직접 받은 PDF의 판과 쪽수를 확인한 뒤 local/manual.json에 검색용 본문을 저장합니다.
import argparse  # 사용자가 입력한 PDF 경로를 받습니다.
import hashlib  # 공개판이 참조하는 설명서와 파일 내용이 같은지 확인합니다.
import io  # 검사한 바이트를 그대로 PDF 해석기에 전달합니다.
import json  # 쪽 번호와 본문을 앱이 읽는 JSON으로 바꿉니다.
import re  # 추출한 한국어 본문이 비어 있거나 깨졌는지 확인합니다.
from pathlib import Path  # 실행 위치와 관계없이 저장소의 local 폴더를 찾습니다.

EXPECTED_SHA256 = "4eeaf5d653d9eb19d0a850033aacf07e22c37852f6ff9ea71f6e4d50fa2fcbb2"  # NPD6592-03 KO 판의 지문입니다.
EXPECTED_PAGES = 282  # 상담 데이터에서 참조하는 전체 쪽수입니다.
ROOT = Path(__file__).resolve().parents[1]  # scripts 폴더의 상위 디렉터리가 앱의 루트입니다.


def extract(source: Path) -> bytes:  # 설명서 한 권을 검증하고 UTF-8 JSON으로 변환합니다.
    if not source.is_file() or source.stat().st_size > 8 * 1024 * 1024:  # 잘못된 경로나 큰 파일의 전체 읽기를 막습니다.
        raise SystemExit("PDF 경로와 크기를 확인하세요. NPD6592-03 KO 판을 지정해 주세요.")  # 해당 판을 다시 선택하도록 안내합니다.
    data = source.read_bytes()  # 원본을 읽기만 하고 파일은 변경하지 않습니다.
    if hashlib.sha256(data).hexdigest() != EXPECTED_SHA256:  # 판이 달라지면 표시된 쪽수가 엉뚱한 곳을 가리킬 수 있습니다.
        raise SystemExit("SHA-256 불일치 · NPD6592-03 KO 원본 PDF만 지원합니다. 기존 자료를 유지합니다.")  # 다른 판의 변환을 중단합니다.
    try:  # 변환 도구는 이 선택 기능에서만 불러옵니다.
        from pypdf import PdfReader  # 페이지를 순서대로 읽는 도구입니다.
    except ImportError as exc:  # 변환용 라이브러리가 준비되지 않았을 때 안내합니다.
        raise SystemExit("pypdf를 불러올 수 없습니다. docs/advanced.md의 Python 설치 단계를 확인하세요.") from exc  # 실행 환경을 확인하게 합니다.
    pdf = PdfReader(io.BytesIO(data))  # SHA-256 검사를 마친 바이트만 해석합니다.
    if len(pdf.pages) != EXPECTED_PAGES:  # 상담 출처와 같은 282쪽인지 확인합니다.
        raise SystemExit("쪽수가 맞지 않습니다. 변환을 중단합니다.")  # 잘못된 쪽수로 저장하지 않습니다.
    pages = {}  # 쪽 번호를 키로 하고 본문을 값으로 사용합니다.
    for number, page in enumerate(pdf.pages, start=1):  # PDF 첫 장을 1쪽으로 셉니다.
        body = page.extract_text().strip()  # 원문 보기에서 문단과 항목을 구분할 수 있도록 줄바꿈을 유지합니다.
        if not re.search("[가-힣]", body) or len(body.encode("utf-16-le")) > 48_000:  # 한글 추출과 앱의 쪽당 24,000자 제한을 확인합니다.
            raise SystemExit(f"{number}쪽의 본문을 확인할 수 없습니다. pypdf와 fonttools 설치를 확인하세요.")  # 불완전한 추출 결과를 보관하지 않습니다.
        pages[str(number)] = body  # 1부터 282까지 실제 쪽수에 맞춰 저장합니다.
    return json.dumps(pages, ensure_ascii=False).encode("utf-8")  # 한글이 그대로 보이도록 인코딩합니다.


def main() -> None:  # 사용자가 지정한 파일을 고정된 로컬 경로로 변환합니다.
    parser = argparse.ArgumentParser(description="Epson NPD6592-03 KO → local/manual.json")  # 도움말에 지원 판과 출력 위치를 표시합니다.
    parser.add_argument("pdf", type=Path, help="직접 내려받은 한국어 설명서 PDF 경로")  # PDF 한 개만 인수로 받습니다.
    payload = extract(parser.parse_args().pdf.expanduser())  # 검증이 끝날 때까지 출력 파일을 만들지 않습니다.
    folder = ROOT / "local"  # 배포 대상에서 제외하는 개인 자료 디렉터리입니다.
    if folder.resolve() != folder:  # 외부 디렉터리로 연결된 바로가기를 거부합니다.
        raise SystemExit("local 폴더가 다른 위치를 가리킵니다. 일반 폴더를 사용하세요.")  # 개인 자료의 예상치 못한 저장을 막습니다.
    folder.mkdir(mode=0o700, exist_ok=True)  # 사용자 전용 로컬 폴더를 준비합니다.
    output = folder / "manual.json"  # 쪽별 본문을 저장할 위치를 하나로 제한합니다.
    try:  # 다른 자료를 덮어쓰지 않도록 새 파일만 생성합니다.
        with output.open("xb") as stream:  # 이미 존재하는 파일은 열지 않습니다.
            stream.write(payload)  # 검증이 끝난 UTF-8 JSON을 기록합니다.
    except FileExistsError:  # 같은 설명서를 다시 변환해도 원래 파일을 유지합니다.
        if output.is_symlink() or not output.is_file() or output.stat().st_size != len(payload) or output.read_bytes() != payload:  # 사용자가 편집한 자료를 보존합니다.
            raise SystemExit("local/manual.json이 이미 존재합니다. 다른 내용을 덮어쓰지 않았습니다. 기존 파일을 별도 보관한 뒤 다시 실행하세요.")  # 백업 방법을 안내합니다.
    print("준비 완료 · local/manual.json · 한국어 282쪽 · 실행 전에 MFP_MANUAL_JSON을 설정하세요.")  # 문서 내용이나 개인 경로는 출력하지 않습니다.


if __name__ == "__main__":  # 명령줄에서 직접 실행했을 때만 변환합니다.
    try:  # 운영체제의 파일 접근 오류를 이해하기 쉽게 안내합니다.
        main()  # 인수 확인부터 쪽별 본문 저장까지 수행합니다.
    except OSError as exc:  # 읽기·쓰기 권한과 경로 오류를 구분할 수 있게 합니다.
        raise SystemExit(f"파일을 처리할 수 없습니다. 경로와 권한을 확인하세요. ({exc.strerror})") from exc  # 경로 전체를 출력하지 않습니다.
