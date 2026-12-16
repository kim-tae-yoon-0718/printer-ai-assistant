// #@title 선택 상담 원문 보기와 자유 대화 검색의 쪽별 자료 검사 v1
// #@markdown 운영자가 지정한 설명서에서 요청한 쪽의 본문을 최대 5개까지 로컬 앱에 전달합니다.
'use strict'; // 변수 이름을 잘못 입력했을 때 즉시 오류를 알립니다.
const fs = require('node:fs'); // 사용자 PC의 설명서 파일만 읽습니다.
const validPage = n => Number.isInteger(n) && n >= 1 && n <= 282; // 지원하는 설명서의 쪽 번호를 검사합니다.

function parseManual(path) { // 서버가 지정한 파일을 읽고 두 상담 방식에 같은 자료 기준을 적용합니다.
  if (!path) return {}; // 설명서 추가는 선택 사항입니다.
  const stat = fs.statSync(path); // 파일을 읽기 전에 종류와 크기를 확인합니다.
  if (!stat.isFile() || stat.size > 8 * 1024 * 1024) throw new Error('설명서 파일을 확인하세요.'); // 폴더와 과도하게 큰 파일은 제외합니다.
  const data = JSON.parse(fs.readFileSync(path, 'utf8').replace(/^\uFEFF/, '')); // UTF-8 BOM이 있는 JSON도 읽습니다.
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('쪽별 자료가 필요합니다.'); // 쪽 번호와 본문의 대응표만 허용합니다.
  for (const [id, text] of Object.entries(data)) { // 한 쪽만 요청해도 전체 자료 형식을 확인합니다.
    if (!validPage(Number(id)) || String(Number(id)) !== id) throw new Error('쪽 번호를 확인하세요.'); // 별칭과 쪽 번호 외의 키를 거부합니다.
    if (typeof text !== 'string' || text.length > 24000) throw new Error('쪽별 본문을 확인하세요.'); // 페이지별로 제한 길이 이내의 텍스트만 허용합니다.
  } // 모든 쪽의 자료 검사를 마칩니다.
  return data; // 원문 보기를 위해 공백과 줄바꿈까지 보존합니다.
} // 자료 구조 검사를 마칩니다.

function readManual(path) { // 파일별 상세 오류는 서버 안에서 처리합니다.
  try { return parseManual(path); } // 지원하는 파일이면 쪽별 본문을 그대로 반환합니다.
  catch { // 경로와 자료 본문이 섞인 오류는 화면에 전달하지 않습니다.
    throw Object.assign(new Error('MFP_MANUAL_JSON 파일을 읽을 수 없습니다. 쪽별 UTF-8 JSON 형식을 확인해 주세요.'), { status: 500 }); // 앱에 설정 오류만 알립니다.
  } // 오류 처리를 마칩니다.
} // 두 상담 방식에 공통으로 적용됩니다.

function readPages(numbers) { // 브라우저에서는 쪽 번호만 지정할 수 있습니다.
  if (!Array.isArray(numbers)) return []; // 파일 경로나 객체 형태의 입력은 읽지 않습니다.
  const requested = new Set(numbers.filter(validPage)); // 유효한 쪽만 남기고 요청한 순서대로 중복을 제거합니다.
  if (!requested.size) return []; // 읽을 쪽이 없으면 파일에 접근하지 않습니다.
  try { // 설명서 파일이 없어도 선택 상담은 계속할 수 있습니다.
    const manual = readManual(process.env.MFP_MANUAL_JSON); // 경로는 실행 환경에서만 가져옵니다.
    const result = []; // 화면에 표시할 쪽과 본문 쌍을 모읍니다.
    for (const page of requested) { // 요청한 순서를 유지합니다.
      if (!Object.hasOwn(manual, page) || !manual[page].trim()) continue; // 없거나 공백뿐인 쪽은 건너뜁니다.
      result.push({ page, text: manual[page] }); // 검색용 요약 대신 해당 쪽 전체를 전달합니다.
      if (result.length === 5) break; // 한 요청에서는 다섯 쪽만 보여줍니다.
    } // 본문 선택을 마칩니다.
    return result; // 로컬 파일명과 경로는 노출하지 않습니다.
  } catch { return []; } // 파일 접근이나 형식 검사에 실패하면 기존 안내를 유지합니다.
} // 선택 상담용 원문 조회를 마칩니다.

module.exports = { readPages, readManual }; // 화면에는 readPages를, 서버의 자료 준비에는 readManual을 사용합니다.
