// #@title 쪽별 원문 조회의 경계와 실패 처리 검사 v1
// #@markdown 가상 자료만 사용해 경로 제한·본문 보존·개수 제한·오류 시 기본 동작을 확인합니다.
'use strict'; // 선언하지 않은 변수의 사용을 방지합니다.
const test = require('node:test'); // 별도 패키지 없이 검사를 실행합니다.
const assert = require('node:assert/strict'); // 값과 자료형을 함께 비교합니다.
const fs = require('node:fs'); // 실제 파일 접근을 테스트용 함수로 교체합니다.
const { readManual, readPages } = require('../src/pages.cjs'); // 실제 앱과 같은 본문 조회 기능을 사용합니다.
const configured = 'mock-pages.json'; // 테스트에서만 쓰는 가상 경로입니다.

function fixture(t, body, size = 1024) { // 테스트가 사용자 파일을 읽지 않도록 설정합니다.
  const previous = process.env.MFP_MANUAL_JSON; // 기존 환경변수를 보관합니다.
  t.after(() => { // 검사가 실패해도 원래 설정을 복구합니다.
    if (previous === undefined) delete process.env.MFP_MANUAL_JSON; // 원래 없던 항목은 남기지 않습니다.
    else process.env.MFP_MANUAL_JSON = previous; // 기존 설정을 복원합니다.
  }); // 복구 작업 등록을 마칩니다.
  process.env.MFP_MANUAL_JSON = configured; // 실제 경로 대신 가상 경로를 지정합니다.
  t.mock.method(fs, 'statSync', () => ({ isFile: () => true, size })); // 가상 파일 크기로 제한을 검사합니다.
  return t.mock.method(fs, 'readFileSync', () => body); // 검사용 문자열만 반환하고 파일 접근 시도를 기록합니다.
} // Node가 각 테스트 후 가상 함수를 해제합니다.

test('설정한 경로에서 요청 순서대로 전체 본문을 최대 다섯 쪽까지 읽는다', t => { // 정상 조회와 개수 제한을 검사합니다.
  const text = '  첫 줄\n' + '한글'.repeat(1000) + '\n마지막 줄  '; // 검색 조각보다 긴 본문과 양끝 공백을 준비합니다.
  const read = fixture(t, '\uFEFF' + JSON.stringify({ 1: text, 2: '  ', 3: '가', 4: '나', 5: '다', 6: '라', 282: '끝' })); // BOM과 누락·공백 쪽을 포함합니다.
  const pages = readPages([0, 282, 1, 1, 2, 100, 283, 3, 4, 5, 6], 'ignored.json'); // 경계·중복·다른 경로 주입을 함께 확인합니다.
  assert.deepEqual(pages.map(row => row.page), [282, 1, 3, 4, 5]); // 범위를 벗어난 쪽·중복·빈 본문은 제외합니다.
  assert.deepEqual(pages[1], { page: 1, text }); // 본문 길이와 줄바꿈·공백 보존을 확인합니다.
  assert.deepEqual(read.mock.calls.map(call => call.arguments[0]), [configured]); // 실행 설정에 지정한 파일만 읽습니다.
}); // 정상 조회 검사를 마칩니다.

test('미설정 또는 유효한 정수 쪽수가 없는 요청은 파일을 읽지 않는다', t => { // 형식이 다른 요청을 검사합니다.
  const read = fixture(t, '{"1":"가"}'); // 파일 접근 여부를 관찰합니다.
  for (const value of [null, 'ignored.json', { page: 1 }, ['1', 1.2, true, {}, 0, 283]]) assert.deepEqual(readPages(value), []); // 숫자로 임의 변환하지 않습니다.
  delete process.env.MFP_MANUAL_JSON; // 파일을 추가하지 않은 기본 실행을 재현합니다.
  assert.deepEqual(readPages([1]), []); // 자료가 없을 때는 기본 상담을 유지합니다.
  assert.equal(read.mock.callCount(), 0); // 디스크에서 읽은 파일이 없어야 합니다.
}); // 미설정 검사를 마칩니다.

test('형식이 잘못된 파일은 본문과 내부 오류를 노출하지 않는다', t => { // 사용자가 다른 자료를 지정한 상황을 검사합니다.
  const read = fixture(t, ''); // 파일의 응답만 바꾸며 반복 검사합니다.
  for (const bad of ['{', '[]', 'null', '{"1":"가","other":"숨김"}', '{"01":"가"}', '{"283":"가"}', '{"1":42}', JSON.stringify({ 1: '가'.repeat(24001) })]) { // 잘못된 자료 형태와 길이입니다.
    read.mock.mockImplementation(() => bad); // 잘못된 자료를 가상 파일 내용으로 설정합니다.
    assert.deepEqual(readPages([1]), []); // 잘못된 자료에서 일부 쪽만 공개하지 않습니다.
    assert.throws(() => readManual(configured), { status: 500 }); // 앱은 설정 문제를 인식할 수 있습니다.
  } // 자료 형식 검사를 마칩니다.
  read.mock.mockImplementation(() => { throw new Error(configured); }); // 파일 접근 오류에 경로가 담긴 경우입니다.
  assert.deepEqual(readPages([1]), []); // 접근 오류에도 선택 상담은 유지합니다.
  assert.throws(() => readManual(configured), err => err.status === 500 && !err.message.includes(configured)); // 오류에서 경로를 제거합니다.
}); // 오류 처리 검사를 마칩니다.

test('8MiB를 넘는 파일은 열지 않는다', t => { // 과도하게 큰 파일을 검사합니다.
  const read = fixture(t, '{"1":"가"}', 8 * 1024 * 1024 + 1); // 한 바이트만 초과한 크기를 가정합니다.
  assert.deepEqual(readPages([1]), []); // 기본값으로 돌아갑니다.
  assert.equal(read.mock.callCount(), 0); // 본문을 읽기 전에 차단합니다.
}); // 크기 제한 검사를 마칩니다.
