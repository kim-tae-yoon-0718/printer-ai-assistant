#@title 자유 대화 실행 자료 복원 및 검증 v1
#@markdown 배포본 v4의 검색·상담 자료 208개와 제공된 PDF를 검증하고 local/runtime/project에 복원합니다.
import hashlib  # 원형의 SHA-256과 비교합니다.
import json  # 고정된 파일 목록을 읽습니다.
import sys  # 잘못된 파일이 있으면 실패 상태로 종료합니다.
import tarfile  # 허용된 일반 파일만 읽습니다.
from pathlib import Path, PurePosixPath  # 저장소 위치와 묶음 내부 경로를 구분합니다.
from tempfile import TemporaryDirectory  # 중간 실패 시 불완전한 자료를 사용하지 않게 합니다.

BASE = Path(__file__).resolve().parent  # 실행 위치에 관계없이 full 폴더를 찾습니다.
ASSETS = BASE / "assets"  # 압축 파일과 지문 목록의 위치입니다.
MANUAL = "epson_l6490_l6460_ko_NPD6592-03.pdf"  # 원본 검색에서 사용한 매뉴얼입니다.


def checked(raw, row):  # 파일 길이와 내용 지문을 모두 검사합니다.
    if len(raw) != row["bytes"] or hashlib.sha256(raw).hexdigest() != row["sha256"]:  # 한 바이트라도 다른 파일을 확인합니다.
        raise ValueError(f"배포 원본과 다른 파일 — {row['path']}")  # 다른 자료로 조용히 대체하지 않습니다.
    return raw  # 확인한 바이트만 복원에 사용합니다.


def relative(name):  # 목록의 이름이 지정 폴더 밖을 가리키지 못하게 합니다.
    path = PurePosixPath(name)  # 운영체제와 무관하게 / 기준으로 나눕니다.
    if not path.parts or path.is_absolute() or ".." in path.parts or "\\" in name or ":" in name or str(path) != name:  # 다른 드라이브나 상위 폴더를 제외합니다.
        raise ValueError(f"잘못된 상대 경로 — {name}")  # 유효하지 않은 목록을 알립니다.
    return path  # 검증을 마친 하위 경로입니다.


def verify(project, rows):  # 최초 복원과 재실행에서 같은 검사를 수행합니다.
    for row in rows:  # PDF와 원본 작업 파일을 모두 확인합니다.
        path = project / relative(row["path"])  # 지정된 파일명만 조회합니다.
        if not path.resolve().is_relative_to(project.resolve()):  # 외부로 연결된 파일을 읽지 않습니다.
            raise ValueError(f"외부 경로 연결 — {path}")  # 임의의 원본을 읽지 않고 중단합니다.
        checked(path.read_bytes(), row)  # 실제 설치된 파일을 다시 읽어 검증합니다.


def prepare(repo=BASE.parent):  # 원본을 수정하지 않고 별도 작업 위치를 만듭니다.
    manifest = json.loads((ASSETS / "runtime-v1.json").read_bytes())  # 배포 원형에서 확인한 209개 파일 목록입니다.
    rows = manifest["files"]  # 필수 자료의 상대 경로와 용량, 지문을 가져옵니다.
    expected = {row["path"]: row for row in rows}  # 이름으로 묶음과 비교합니다.
    manuals = [name for name in expected if PurePosixPath(name).name == MANUAL]  # 매뉴얼의 원래 위치를 찾습니다.
    if len(rows) != 209 or len(expected) != 209 or len(manuals) != 1:  # 누락·중복을 검사합니다.
        raise ValueError("실행 자료 209개와 매뉴얼 위치를 확인해 주세요.")  # 불완전한 설치를 막습니다.
    verify(BASE, manifest["services"])  # 검색·상담 원형 코드도 배포본과 비교합니다.
    manual = checked((repo / "manual" / MANUAL).read_bytes(), expected.pop(manuals[0]))  # 공식 PDF의 정확한 판을 확인합니다.
    archive = ASSETS / "runtime-v1.tar.gz"  # 모델 가중치와 평가 원본은 이 파일에 없습니다.
    checked(archive.read_bytes(), manifest["archive"])  # 압축 해제 전에 묶음 전체를 확인합니다.
    project = repo / "local/runtime/project"  # 검색 서비스와 웹앱이 함께 사용하는 읽기 전용 원형 위치입니다.
    if project.exists():  # 다시 실행할 때 기존 파일을 덮어쓰지 않습니다.
        verify(project, rows)  # 기존 설치의 원형 여부를 확인합니다.
        return project  # 동일한 설치를 재사용합니다.
    project.parent.mkdir(parents=True, exist_ok=True)  # 저장소 안에 작업용 폴더를 만듭니다.
    with TemporaryDirectory(dir=project.parent) as temp:  # 같은 디스크의 전용 임시 공간에서 검증합니다.
        staged = Path(temp) / "project"  # 완성된 묶음만 실제 경로로 옮깁니다.
        with tarfile.open(archive, "r:gz") as bundle:  # 원본 경로·소유권을 그대로 복사하는 일괄 추출을 피합니다.
            for member in bundle:  # 매뉴얼 외 208개 파일을 차례로 복원합니다.
                row = expected.pop(member.name, None)  # 중복 파일은 두 번째부터 허용하지 않습니다.
                if row is None or not member.isfile() or member.size != row["bytes"]:  # 링크, 크기 변경, 미등록 항목을 차단합니다.
                    raise ValueError(f"묶음 구성 불일치 — {member.name}")  # 잘못된 파일명을 알려 줍니다.
                path = staged / relative(member.name)  # 서비스가 기대하는 하위 폴더를 구성합니다.
                path.parent.mkdir(parents=True, exist_ok=True)  # 필요한 폴더만 준비합니다.
                with bundle.extractfile(member) as stream:  # 일반 파일의 본문만 읽습니다.
                    path.write_bytes(checked(stream.read(), row))  # 줄바꿈을 포함한 원본 바이트를 보존합니다.
        if expected:  # 목록의 모든 항목을 한 번씩 확인했는지 검사합니다.
            raise ValueError(f"자료 누락 — {next(iter(expected))}")  # 첫 누락 경로를 표시합니다.
        pdf = staged / relative(manuals[0])  # 원형 코드가 읽는 매뉴얼 위치입니다.
        pdf.parent.mkdir(parents=True, exist_ok=True)  # 원본 코퍼스 폴더를 만듭니다.
        pdf.write_bytes(manual)  # 압축 파일에는 중복해서 넣지 않은 PDF를 배치합니다.
        verify(staged, rows)  # 설치 직후 다시 읽어 209개 모두 비교합니다.
        staged.rename(project)  # 모든 지문이 일치할 때만 런타임에 노출합니다.
    return project  # 검증한 경로를 호출자에게 돌려줍니다.


if __name__ == "__main__":  # 직접 실행할 때만 복원합니다.
    try:  # 누락이나 전송 오류를 구별해 알려 줍니다.
        prepare()  # 모델·외부 API 호출 없이 설치합니다.
    except (OSError, ValueError, tarfile.TarError) as error:  # 불일치 자료를 자동으로 덮어쓰지 않습니다.
        sys.exit(f"복원 실패 — {error}")  # 실행 스크립트에 실패를 알립니다.
    print("실행 자료 209개 및 서비스 파일 4개 검증 완료 · local/runtime/project")  # 성공 시 확인한 범위만 표시합니다.
