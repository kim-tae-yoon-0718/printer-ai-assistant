// #@title 같은 컴퓨터의 확인된 OS를 문의 사이에서 재사용하는 선택 엔진 v17
// #@markdown 이미 확인한 OS가 다음 질문의 한 항목에 확실히 대응하면 재질문을 생략하고 출처를 기록합니다. 미확인·범위가 넓은 버전·환경 변경은 구분합니다.
"use strict"; // 잘못된 전역값 사용을 막습니다.
const copy = value => JSON.parse(JSON.stringify(value)); // 화면과 상태의 원형을 복사합니다.
const OS_FACT_REUSE_CONTRACT = {version:"v1",scopes:["device","client"],rule:"고객이 확인한 OS 범위가 현재 제공 항목 하나에 전부 포함될 때만 재사용; 기타·모름·여러 항목에 걸친 버전은 추정하지 않음"}; // 자연어 해석 없이 정확 선택 범위만 재사용하는 계약입니다.
const CLIENT_CONTEXT_CONTRACT = { // 직접 확인한 선택값의 환경 범위만 비교하는 계약입니다.
  version: "v4", // 새 명시 구체 확인 뒤 낡은 미분류 상태도 해제하는 계약입니다.
  selectors: { // 자연어 해석 없이 정확히 일치하는 선택값만 사용합니다.
    os_family: {Windows:["win_xp","win_vista","win_7","win_8","win_81","win_10","win_later"],"Mac OS":["mac_old","mac_new"],"Windows Server":["server"],iOS:["ios"],Android:["android_old","android_new"]}, // 고객이 명시 선택한 OS 계열 범위입니다.
    panel_scan_os: {win_new:["win_7","win_8","win_81","win_10","win_later"],win_old:["win_xp","win_vista"],mac_new:["mac_new"],mac_old:["mac_old"],other:[]}, // 원문 75쪽의 제어판 스캔 OS 선택 범위입니다.
    scan_launch_os: {"Windows 10":["win_10"],"Windows 8.1/8":["win_81","win_8"],"Windows 7":["win_7"],"Mac OS":["mac_old","mac_new"],"Windows Vista/XP":["win_vista","win_xp"],other:[]}, // 원문 75~76쪽의 실행 OS 선택 범위입니다.
    mac_scansmart_version: {el_capitan_or_later:["mac_new"],event_manager_versions:["mac_old"],other:[]}, // Mac 버전 선택을 다른 OS로 추측하지 않습니다.
    wsd_port_os: {"Windows 10":["win_10"],"Windows 8.1":["win_81"],"Windows 8":["win_8"],"Windows 7":["win_7"],"Windows Vista":["win_vista"],other:[]}, // WSD 준비에서 명시한 Windows 버전입니다.
    wsd_scan_os: {"Windows 10":["win_10"],"Windows 8.1":["win_81"],"Windows 8":["win_8"],"Windows 7":["win_7"],"Windows Vista":["win_vista"],other:[]}, // WSD 스캔에서 명시한 Windows 버전입니다.
    android_enabler_version: {supported:["android_new"],older:["android_old"],unknown:[]} // Android 지원 버전 확인 범위입니다.
  }, // 범위의 교집합은 기존 선택과 충돌하는지만 판단하며 새 기기 사실을 생성하지 않습니다.
  uncertain_parent_facts: {mac_scansmart_version:{os_family:"Mac OS",scan_launch_os:"Mac OS"},android_enabler_version:{os_family:"Android"}}, // 버전 미확인에서도 이미 직접 선택한 상위 계열만 보존하며 새 값을 생성하지 않습니다.
  dependent_fields: ["computer_scan_apps_ready","pcfax_apps_ready","wsd_english","wsd_prepared","b_mac_print_menu_scope","smart_panel_installed","b_install_admin","b_install_network","b_install_mode","b_genuine_driver_observed","b_remove_admin","b_remove_jobs","b_update_ready","b_update_list","b_checker_result","b_checker_solution_performed","b_checker_current_state","b_pcfax_win","b_pcfax_mac","b_monitor_observed","b_offline_observed","b_queue_observed","b_print_stage","c_disc_ready","c_fax_app_installed","c_pc_fax_enabled","c_photo_driver","c_web_same_network","c_web_wsd","mac_fax_store_selected","wsd_icon_result","wsd_install_stage","wsd_port_driver","wsd_port_network"] // 클라이언트 환경이 달라지면 재확인이 필요한 설치·준비 사실입니다.
}; // 프린터 모델·전화선 팩스 준비·프린터 인터넷 사실은 OS 변경만으로 지우지 않습니다.
class SourceChoiceService { // 고객 화면과 선택 누적을 담당합니다.
  constructor(catalog, options = {}) { // 고정한 자료 한 판을 세션에 연결합니다.
    this.catalog = catalog; // 원문에서 새로 작성한 상황 자료입니다.
    this.contextContract = catalog.client_context_contract || CLIENT_CONTEXT_CONTRACT; // 자료가 명시한 계약이 있으면 같은 검증 계약으로 사용합니다.
    this.clientDependentFields = new Set([...this.contextContract.dependent_fields,...catalog.scenarios.flatMap(scenario=>scenario.fields).filter(field=>field.context_dependency === "client").map(field=>field.id)]); // 새 필드는 의미를 자동 추측하지 않고 명시 선언으로만 확장합니다.
    this.events = []; // 실제 제공 화면과 선택을 순서대로 보관합니다.
    this.jobs = []; // 모델 호출 없이 내부 검토 대기 기록을 보관합니다.
    this.sessionId = options.sessionId || "LOCAL-" + Date.now(); // 현재 고객 세션 식별자입니다.
    this.state = {revision: 0, deviceEpoch: 0, clientEpoch: 0, inquiryEpoch: 0, appliedEffects: [], clientContextChanges: [], osFactReuses: [], confirmed: {}, answers: [], currentScenario: null, currentCase: null}; // 직접 확인·환경 변경·확정 OS 재사용의 출처를 함께 보존합니다.
    this.handlers = new Map(); // 현재 화면에 실제 제공한 선택만 실행합니다.
    this.page = 0; // 문의 목록의 현재 페이지입니다.
    this.category = null; // 현재 문의 분야입니다.
    this._products(); // 고객 첫 화면을 준비합니다.
    this._record(null); // 최초 제공 화면도 기록합니다.
  }
  _set(kind, title, options, answer = null, extra = {}) { // 새 고객 화면을 발행합니다.
    this.handlers = new Map(options.map(option => [option.id, option.run])); // 실제 제공 선택의 동작만 등록합니다.
    const prepared = this._preparationAnswer(kind, answer, extra); // 명시 등록된 공통 준비만 같은 문의의 화면에 동반합니다.
    this.screen = {id: this.sessionId + ":" + this.state.revision, kind, title, options: options.map(({id, label, value}) => ({id, label, ...(value === undefined ? {} : {value})})), answer: prepared, ...extra}; // 기존 선택과 상태는 유지하고 표시 본문만 조립합니다.
  }
  _preparationAnswer(kind, answer, extra) { // 자료에 직접 선언된 준비 사항만 출력합니다.
    const scenario = this.catalog.scenarios.find(item => item.id === this.state.currentScenario); // 현재 실제로 선택한 문의입니다.
    const common = scenario?.common_preparation; // 문구 추측 없이 작성자가 검토한 공통 안내만 사용합니다.
    const question = kind === "question" && extra.field === common?.question_field; // 원문이 적용되는 조건 선택 화면만 허용합니다.
    if (!common || !(kind === "answer" || question)) return answer ? copy(answer) : null; // 다른 문의·상담사·종료 화면은 그대로 유지합니다.
    const sections = [{id: common.id, title: common.title, text: common.text, source_pages: copy(common.source_pages), is_common_preparation: true}]; // 모든 지원 선택에 같은 공통 두 문장만 동반합니다.
    const reference = question ? scenario.preparation_reference : null; // 조건부 일반 용지 안내는 선택 화면에서 별도로 제공합니다.
    if (reference) sections.push({id: reference.id, title: reference.title, text: reference.text, source_pages: copy(reference.source_pages), is_common_preparation: false}); // 사진 예외가 있는 내용을 공통 항목으로 등록하지 않습니다.
    const base = answer ? copy(answer) : {text: "", source_pages: [], visual_pages: [], generated: false, source_document: this.catalog.source.path}; // 기존 기술 답변을 변경하지 않고 복사합니다.
    const addition = sections.map(section => section.title + ":\n" + section.text).join("\n\n"); // 고객에게 적용 범위를 제목과 함께 보여 줍니다.
    const pages = [...new Set([...(base.source_pages || []), ...sections.flatMap(section => section.source_pages)])]; // 기존 출처를 유지하며 공통 원문 쪽을 추가합니다.
    return {...base, text: [base.text, addition].filter(Boolean).join("\n\n"), base_text: base.text, source_pages: pages, preparation_sections: sections}; // 원래 본문과 실제 표시를 함께 기록합니다.
  } // 준비 사항 표시 도구의 끝입니다.
  _common() { // 어느 하위 화면에서도 나갈 수 있는 선택입니다.
    return [{id: "OTHER", label: "같은 프린터의 다른 문의 선택", run: () => this._categories()}, {id: "NEW_DEVICE", label: "다른 프린터로 변경", run: () => {this.state.deviceEpoch += 1; this.state.inquiryEpoch += 1; this.state.confirmed = {}; this.state.currentScenario = null; this.state.currentCase = null; this._products();}}, {id: "CONSULT", label: "준비된 안내 외 문의 — 상담사 확인", run: () => this._consult("customer_requested_other_guidance")}, {id: "END", label: "종료", run: () => this._end()}]; // 미준비 문의를 숨기지 않습니다.
  }
  _products() { // 원문 표지에 있는 제품을 고르게 합니다.
    this._set("product", "사용 중인 프린터를 선택해 주세요.", ["L6490 Series", "L6460 Series"].map(value => ({id: "PRODUCT:" + value, label: value, value, run: () => {this.state.confirmed.product_model = {value, scope: "device", deviceEpoch: this.state.deviceEpoch}; this._categories();}})).concat([{id: "PRODUCT:OTHER", label: "목록에 없는 제품", run: () => this._consult("product_outside_manual")}, {id: "END", label: "종료", run: () => this._end()}])); // 제품 밖의 안내를 적용하지 않습니다.
  }
  _categories() { // 새 문의에서 기기 정보만 재사용합니다.
    this.state.inquiryEpoch += 1; // 새 문의의 관찰 회차를 시작합니다.
    for (const [key, item] of Object.entries(this.state.confirmed)) if (item.scope !== "device") delete this.state.confirmed[key]; // 이전 문의의 수행 결과를 새 조치에 재사용하지 않습니다.
    this.state.currentScenario = null; // 이전 문의를 종료합니다.
    this.state.currentCase = null; // 이전 상황 결정을 재사용하지 않습니다.
    this._set("categories", "어떤 안내가 필요한가요?", this.catalog.categories.map(category => ({id: "CATEGORY:" + category.id, label: category.label, run: () => {this.category = category.id; this.page = 0; this._goals();}})).concat(this._common().filter(option => option.id !== "OTHER"))); // 작성된 문의 분야만 제공합니다.
  }
  _goals() { // 고객이 확인하고 싶은 목적을 고릅니다.
    const list = this.catalog.scenarios.filter(item => (item.category === this.category || (item.navigation_categories || []).includes(this.category))); // 현재 분야의 원문 지원 문의입니다.
    const size = 12; // 한 화면의 문의 목록 길이입니다.
    const options = list.slice(this.page * size, (this.page + 1) * size).map(item => ({id: "SCENARIO:" + item.id, label: item.title, run: () => this._begin(item.id)})); // 제목만 보고 상태를 단정하지 않습니다.
    if (this.page > 0) options.push({id: "PREVIOUS", label: "이전 항목 목록", run: () => {this.page -= 1; this._goals();}}); // 이전 페이지로 이동합니다.
    if ((this.page + 1) * size < list.length) options.push({id: "NEXT_PAGE", label: "다음 항목 목록", run: () => {this.page += 1; this._goals();}}); // 나머지 원문 지원 문의도 도달 가능하게 합니다.
    this._set("goals", this.catalog.categories.find(item => item.id === this.category).label + "에서 필요한 안내를 선택해 주세요.", options.concat(this._common()), null, {page: this.page + 1, total: list.length, category_id:this.category}); // 실제 문의 선택지를 표시합니다.
  }
  _scenario() { // 현재 선택한 문의의 고정 명세를 읽습니다.
    return this.catalog.scenarios.find(item => item.id === this.state.currentScenario); // 자유문장으로 문의를 추측하지 않습니다.
  }
  _begin(id, linked = false, entryFacts = {}) { // 고객이 고른 문의를 시작합니다.
    this.state.currentScenario = id; // 문의를 누적 상태에 연결합니다.
    this.state.currentCase = null; // 새 상황의 조건을 확인합니다.
    const scenario = this._scenario(); // 고정된 상황 명세입니다.
    for (const field of scenario.fields) if (field.scope === "observation" && !linked) delete this.state.confirmed[field.id]; // 새 수행 회차에 지난 검사 결과를 쓰지 않습니다.
    const entries = Object.entries({...scenario.entry_facts, ...entryFacts}); // 문의 선택에 명시된 조건만 함께 확인합니다.
    const conflict = entries.find(([key, value]) => (scenario.fields.find(field => field.id === key)?.scope === "device" || ["product_model","os_family"].includes(key)) && ((this._value(key) !== undefined && !this._same(this._value(key), value)) || this._contextConflicts(key,value).length)); // 이전 확정 사실과 충돌하는 선택을 감지합니다.
    if (conflict) return this._set("entry_conflict", "이 안내의 적용 조건과 앞서 선택한 조건이 달라요. 변경하시겠습니까?", [{id: "ENTRY:CHANGE", label: "지금 선택한 안내의 조건으로 변경", run: () => {for (const [key, value] of entries) this._confirmFact(key,value,scenario.fields.find(field => field.id === key)?.scope || (["product_model","os_family"].includes(key) ? "device" : "inquiry"),"explicit_scenario_entry"); this._resolve();}}, {id: "ENTRY:KEEP", label: "앞선 조건 유지하고 다른 안내 선택", run: () => this._goals()}].concat(this._common())); // 고객의 명시 변경 없이 사실을 덮지 않습니다.
    for (const [key, value] of entries) this._confirmFact(key,value,scenario.fields.find(field => field.id === key)?.scope || (["product_model","os_family"].includes(key) ? "device" : "inquiry"),"explicit_scenario_entry"); // 화면에 명시된 조건을 실제 선택으로 저장합니다.
    this._resolve(); // 필요한 나머지 조건만 질문합니다.
  }
  _contextDescriptor(key, value) { // 명시 선택값에 작성된 환경 범위를 읽습니다.
    const values = this.contextContract.selectors[key]; // 등록된 OS 선택 필드인지 확인합니다.
    return values && Object.hasOwn(values, value) ? values[value] : null; // 미등록 의미를 코드가 추측하지 않습니다.
  }
  _contextConflicts(key, value) { // 새 OS 선택과 양립하지 않는 기존 명시 선택을 찾습니다.
    const proposed = this._contextDescriptor(key,value); // 새 선택이 명시한 범위입니다.
    if (proposed === null || proposed.length === 0) return []; // 미확인은 다른 구체 OS라는 뜻이 아니므로 상위 계열과 충돌로 판단하지 않습니다.
    return Object.entries(this.state.confirmed).filter(([oldKey,item])=>{const previous=this._contextDescriptor(oldKey,item.value); if(previous===null)return false; if(oldKey===key&&!this._same(item.value,value))return true; if(previous.length===0)return false; return !previous.some(candidate=>proposed.includes(candidate));}).map(([oldKey,item])=>({field:oldKey,value:copy(item.value)})); // 범위가 겹치면 세부 확인으로 보고 현재 설치를 보존합니다.
  }
  _invalidateClientContext(trigger, descriptor = null, forceAllDevice = false, uncertainParents = {}) { // 명시 변경에 해당하는 오래된 클라이언트 사실만 비웁니다.
    const invalidated = []; // 어떤 실제 이전 선택이 무효화됐는지 보관합니다.
    for (const [key,item] of Object.entries(this.state.confirmed)) { // 현재 실제 확정 선택만 대상으로 합니다.
      if (key === "product_model") continue; // 같은 프린터의 제품은 보존합니다.
      const prior = this._contextDescriptor(key,item.value); // 이전 OS 선택의 선언 범위를 읽습니다.
      const incompatible = prior !== null && (descriptor === null || (descriptor.length === 0 ? !(Object.hasOwn(uncertainParents,key)&&this._same(item.value,uncertainParents[key])) : !prior.some(candidate=>descriptor.includes(candidate)))); // 새 범위와 양립하는 OS 별명은 남깁니다.
      const dependent = this.clientDependentFields.has(key) || item.scope === "client"; // 이전 PC의 설치·준비·검사 사실을 새 환경에 재사용하지 않습니다.
      if (incompatible || dependent || (forceAllDevice && ["device","client","observation"].includes(item.scope))) {invalidated.push({field:key,previous:copy(item)}); delete this.state.confirmed[key];} // 새 환경의 완료값을 대신 채워 넣지 않습니다.
    }
    this.state.clientEpoch += 1; // 실제로 환경이 바뀐 회차를 구분합니다.
    this.state.clientContextChanges.push({clientEpoch:this.state.clientEpoch,revision:this.state.revision,trigger:copy(trigger),invalidated}); // OS 변경의 원인과 삭제한 사실을 감사 기록으로 남깁니다.
  }
  _confirmFact(key, value, scope, origin) { // 실제 선택 또는 제목에 명시된 적용 조건만 저장합니다.
    const conflicts = this._contextConflicts(key,value); // 다른 이름의 OS 선택도 정확한 계약으로 비교합니다.
    const descriptor = this._contextDescriptor(key,value); // 선택한 값의 지원 범위를 읽습니다.
    const uncertain = descriptor !== null && descriptor.length === 0; // 버전 모름과 미분류 상태를 구체 OS로 해석하지 않습니다.
    if (uncertain && !this._same(this._value(key),value)) this._invalidateClientContext({kind:"explicit_context_unverified",field:key,value:copy(value),origin},descriptor,false,this.contextContract.uncertain_parent_facts?.[key] || {}); // 미확인 선택에서 과거 구체 버전·설치 완료는 재사용하지 않습니다.
    else if (conflicts.length) this._invalidateClientContext({kind:"explicit_os_selection_change",field:key,value:copy(value),origin,conflicts},descriptor); // 실제로 다른 구체 OS를 고른 경우만 구체 변경으로 처리합니다.
    const superseded = []; // 새 명시 확인으로 더 이상 유효하지 않은 미분류 선택을 보관합니다.
    if (descriptor && descriptor.length) for (const [oldKey,item] of Object.entries(this.state.confirmed)) { // 실제 구체 환경 선택에서만 확인합니다.
      const previous = this._contextDescriptor(oldKey,item.value); // 앞선 선택의 선언 범위를 읽습니다.
      const parents = this.contextContract.uncertain_parent_facts?.[oldKey] || {}; // 미확인 하위 선택과 양립하는 상위 계열 관계입니다.
      const parentOnly = Object.hasOwn(parents,key) && this._same(parents[key],value); // 같은 계열만 다시 확인한 경우 하위 버전 모름을 유지합니다.
      if (oldKey !== key && previous && previous.length === 0 && !parentOnly) {superseded.push({field:oldKey,previous:copy(item)});delete this.state.confirmed[oldKey];} // 새 구체 확인 뒤에도 과거 기타 값 때문에 지원 한계에 고착되지 않게 합니다.
    }
    if (superseded.length) this.state.clientContextChanges.push({clientEpoch:this.state.clientEpoch,revision:this.state.revision,trigger:{kind:"explicit_scope_confirmation",field:key,value:copy(value),origin},invalidated:superseded}); // 값을 대신 채우지 않고 지운 근거만 기록합니다.
    this.state.confirmed[key] = {value:copy(value),scope,deviceEpoch:this.state.deviceEpoch,clientEpoch:this.state.clientEpoch,inquiryEpoch:this.state.inquiryEpoch,confirmation_origin:origin,confirmed_revision:this.state.revision}; // 직접 선택과 검토된 OS 재사용의 확인 출처를 구분합니다.
  }
  _reuseKnownOS(field) { // 필요한 OS 조건에만 이미 확인한 동일 컴퓨터의 선택을 연결합니다.
    if (this._value(field.id) !== undefined || !OS_FACT_REUSE_CONTRACT.scopes.includes(field.scope) || !this.contextContract.selectors[field.id]) return false; // 일반 기기 사실·관찰·이미 받은 모름 값을 임의로 채우지 않습니다.
    const sources = Object.entries(this.state.confirmed).filter(([key,item]) => key !== field.id && item.deviceEpoch === this.state.deviceEpoch && OS_FACT_REUSE_CONTRACT.scopes.includes(item.scope)).map(([key,item]) => ({key,item,domain:this._contextDescriptor(key,item.value)})).filter(source => source.domain && source.domain.length); // 현재 장부에 유효하게 남아 있는 명시 OS만 사용합니다.
    const matches = field.options.map(option => ({option,domain:this._contextDescriptor(field.id,option.value)})).filter(candidate => candidate.domain && candidate.domain.length).map(candidate => ({...candidate,sources:sources.filter(source => source.domain.every(value => candidate.domain.includes(value)))})).filter(candidate => candidate.sources.length && sources.every(source => source.domain.some(value => candidate.domain.includes(value)))); // 확인 범위 전체가 포함되고 다른 확인 사실과도 양립하는 항목만 찾습니다.
    if (matches.length !== 1) return false; // Windows 8/8.1처럼 현재 항목 여러 개에 걸치거나 미지원이면 그대로 질문합니다.
    const match = matches[0]; // 현재 화면에서 제공할 수 있는 단 하나의 정확 대응 항목입니다.
    const originals = match.sources.flatMap(source => source.item.derived_from?.kind === "known_os_reuse" ? source.item.derived_from.original_confirmations : [{field:source.key,value:copy(source.item.value),confirmation_origin:source.item.confirmation_origin || "prior_explicit_selection",deviceEpoch:source.item.deviceEpoch,clientEpoch:source.item.clientEpoch,confirmed_revision:source.item.confirmed_revision}]); // 재사용을 거듭해도 최초 고객 확인의 출처를 잃지 않습니다.
    const originalConfirmations = [...new Map(originals.map(item => [JSON.stringify(item),item])).values()]; // 같은 최초 확인을 중복 기록하지 않습니다.
    this._confirmFact(field.id,match.option.value,field.scope,"known_os_reuse"); // 명시된 OS 범위 대응으로만 필요한 현재 조건을 확정합니다.
    const provenance = {kind:"known_os_reuse",contract_version:OS_FACT_REUSE_CONTRACT.version,target_field:field.id,target_value:copy(match.option.value),source_fields:match.sources.map(source => source.key),original_confirmations:originalConfirmations,deviceEpoch:this.state.deviceEpoch,clientEpoch:this.state.clientEpoch,inquiryEpoch:this.state.inquiryEpoch,revision:this.state.revision}; // 추정과 구별할 수 있는 정확 재사용 장부입니다.
    this.state.confirmed[field.id].derived_from = copy(provenance); // 실제 현재 값에 원래 확인 근거를 연결합니다.
    this.state.osFactReuses.push(provenance); // 고객 재질문을 생략한 위치를 실제 세션에 남깁니다.
    return true; // 다음 누락 조건이나 저장 안내로 진행합니다.
  }
  _value(field) { // 현재 확인된 사실만 읽습니다.
    return this.state.confirmed[field]?.value; // 직접 확인 또는 출처가 기록된 OS 재사용 값만 반환합니다.
  }
  _same(first, second) { // 고정 선택값의 정확한 동치를 비교합니다.
    return JSON.stringify(first) === JSON.stringify(second); // 자연어 뜻을 코드로 판단하지 않습니다.
  }
  _compatible(when) { // 이미 확인한 조건과 모순되는 후보를 제외합니다.
    return Object.entries(when || {}).every(([key, value]) => this._value(key) === undefined || this._same(this._value(key), value)); // 모름을 일치로 확정하지 않습니다.
  }
  _complete(when) { // 답변에 필요한 조건이 모두 확인됐는지 검사합니다.
    return Object.entries(when || {}).every(([key, value]) => this._value(key) !== undefined && this._same(this._value(key), value)); // 실제 제공 선택의 값만 비교합니다.
  }
  _ask(field, resume) { // 답을 결정하는 데 필요한 한 조건을 묻습니다.
    const scenario = this._scenario(); // 질문의 원문 지원 범위를 확인합니다.
    const options = field.options.map((option, index) => ({id: "VALUE:" + field.id + ":" + index, label: option.label, value: option.value, run: () => {this._confirmFact(field.id,option.value,field.scope || "inquiry","explicit_question_choice"); resume();}})); // 표시된 항목만 상태로 저장합니다.
    options.push({id: "UNKNOWN:" + field.id, label: "현재 확인하지 못함·모름", run: () => this._consult("required_condition_unknown", {field: field.id})}); // 필요한 조건의 미확인은 기술 안내로 건너뛰지 않습니다.
    options.push({id: "NONE:" + field.id, label: "이 선택지 중 해당하는 것이 없음", run: () => this._consult("condition_outside_supported_values", {field: field.id})}); // 원문 미지원 상태를 구분합니다.
    this._set("question", field.prompt, options.concat(this._common()), null, {field: field.id, scenario: scenario.id}); // 고객이 확인할 수 있는 질문을 보여줍니다.
  }
  _resolve() { // 누적된 선택으로 준비된 상황을 결정합니다.
    const scenario = this._scenario(); // 선택한 문의의 명세입니다.
    const candidates = scenario.cases.filter(item => this._compatible(item.when)); // 현재 조건에서 가능한 상황들입니다.
    if (!candidates.length) return this._consult("no_source_supported_case"); // 조건 조합이 원문 밖이면 중단합니다.
    const unknownFields = scenario.fields.filter(field => this._value(field.id) === undefined && candidates.some(item => Object.hasOwn(item.when || {},field.id))); // 현재 가능한 답변을 구분하는 미확인 조건입니다.
    const missing = unknownFields.find(field => candidates.every(item => Object.hasOwn(item.when || {},field.id))) || unknownFields[0]; // 실제 답 결정에 쓰이는 누락 조건만 찾습니다.
    if (missing && this._reuseKnownOS(missing)) return this._resolve(); // 같은 OS가 이미 확정됐으면 고객에게 다시 묻지 않습니다.
    if (missing) return this._ask(missing, () => this._resolve()); // 이미 확인한 기기 정보는 다시 묻지 않습니다.
    const ready = candidates.filter(item => this._complete(item.when)); // 조건을 만족한 상황만 남깁니다.
    if (ready.length !== 1) return this._consult("ambiguous_authored_case", {case_ids: ready.map(item => item.id)}); // 서로 다른 답이 겹치면 임의로 하나를 선택하지 않습니다.
    const selected = ready[0]; // 확인된 상황입니다.
    this.state.currentCase = selected.id; // 실제 상황 식별자를 보관합니다.
    if (selected.disposition && selected.disposition !== "answer") return this._consult(selected.disposition, {source_pages: selected.answer.source_pages, explanation: selected.answer.text, policy_ref: selected.policy_ref || null}); // 원문 모순을 확정 기술 안내로 내보내지 않습니다.
    this._showAnswer(selected); // 저장된 완성 안내만 제공합니다.
  }
  _case() { // 현재 선택된 상황의 고정 답변을 읽습니다.
    return this._scenario().cases.find(item => item.id === this.state.currentCase); // 별도 모델의 답을 사용하지 않습니다.
  }
  _showAnswer(selected) { // 상황에 미리 연결한 답변을 표시합니다.
    const scenario = this._scenario(); // 문의 제목과 출처를 가져옵니다.
    const effectKey = this.state.inquiryEpoch + ":" + selected.id; // 같은 변경 사실을 단순 재열람할 때 중복 적용하지 않습니다.
    if (selected.context_change === "client" && !this.state.appliedEffects.includes(effectKey)) { // 고객이 컴퓨터 교체를 명시 선택했을 때만 적용합니다.
      this._invalidateClientContext({kind:"explicit_client_replacement",scenario:scenario.id,case_id:selected.id},null,true); // 실제 컴퓨터 교체를 선택했을 때 제품 외 이전 환경을 무효화합니다.
      this.state.appliedEffects.push(effectKey); // 같은 변경 안내를 재열람해도 중복 초기화하지 않습니다.
    }
    const answer = {...copy(selected.answer), scenario_id: scenario.id, case_id: selected.id, source_document: this.catalog.source.path, generated: false}; // 실제 저장 본문과 원문 출처를 보존합니다.
    this.state.answers.push({case_id: selected.id, revision: this.state.revision, inquiryEpoch: this.state.inquiryEpoch}); // 어떤 안내가 나갔는지 기록합니다.
    const options = [{id: "RESOLVED", label: "필요한 안내를 받았고 문제가 해결됨", run: () => this._set("resolved", "현재 선택으로 해결됐음을 확인했어요.", this._common(), {text: "고객이 문제가 해결됐다고 선택했습니다.", source_pages: [], generated: false})}]; // 실제 해결 여부는 고객이 선택합니다.
    if ((selected.next || []).length) options.push({id: "FOLLOWUP", label: "안내 후 결과를 확인하고 다음 단계로 진행", run: () => this._resolveNext()}); // 원문이 지원하는 결과 분기로 연결합니다.
    options.push({id: "SAME_TOPIC", label: "같은 문의의 다른 안내 확인", run: () => {this.page = 0; this._goals();}}); // 고객의 다른 확인 목적을 선택으로 받습니다.
    options.push({id: "NOT_RESOLVED", label: "안내를 확인하거나 수행했지만 해결되지 않음", run: () => (selected.next || []).length ? this._resolveNext() : this._consult("source_has_no_verified_further_step")}); // 준비되지 않은 재시험을 무한 반복하지 않습니다.
    options.push({id: "EDIT", label: "확인한 조건 수정", run: () => this._edit()}); // 명시적인 고객 변경을 받습니다.
    const answerTitle = selected.answer_title || scenario.answer_title; // 선택지 문구와 별도로 검토한 안내 제목을 가져옵니다.
    if (typeof answerTitle !== "string" || !answerTitle.trim()) throw new Error("answer_title_not_prepared"); // 누락된 제목을 고객 문의 문구로 몰래 대체하지 않습니다.
    this._set("answer", answerTitle, options.concat(this._common()), answer, {scenario: scenario.id, case_id: selected.id}); // 완성 안내와 후속 선택을 함께 전달합니다.
  }
  _edit() { // 기존 사실이 바뀐 경우에만 다시 확인합니다.
    const scenario = this._scenario(); // 현재 문의에서 쓰는 조건입니다.
    this._set("edit", "어떤 조건이 바뀌었나요?", scenario.fields.filter(field => this._value(field.id) !== undefined).map(field => ({id: "EDIT:" + field.id, label: field.prompt, run: () => {if(Object.hasOwn(this.contextContract.selectors,field.id))return this._ask(field,()=>this._resolve()); delete this.state.confirmed[field.id]; this._resolve();}})).concat(this._common())); // 이미 확인한 조건을 무조건 다시 묻지 않습니다.
  }
  _resolveNext() { // 여러 후속 중 고객이 원하는 다음 안내를 먼저 고르게 합니다.
    const edges = this._case().next || []; // 현재 원문 상황에 연결된 후속 명세입니다.
    const candidates = edges.filter(item => (item.reset_fields || []).length || this._compatible(item.when)); // 이미 모순되는 후속은 실행하지 않습니다.
    if (!candidates.length) return this._set("no_applicable_followup", "현재 확인된 결과에 맞는 후속 안내를 선택할 수 없어요.", [{id:"CURRENT",label:"현재 조건에 맞는 안내 다시 확인",run:()=>this._resolve()}].concat(this._common())); // 가능한 다른 현재 안내를 버리고 모델로 곧바로 넘기지 않습니다.
    this._set("followups", "이어갈 안내를 선택해 주세요. 필요한 조건은 선택 후 확인합니다.", candidates.map((item,index)=>({id:"FOLLOWUP:"+index,label:item.label,run:()=>this._confirmEdge(item)})).concat(this._common())); // 다른 후속에만 필요한 관찰을 미리 묻지 않습니다.
  }
  _confirmEdge(item, fresh = true) { // 고객이 실제 선택한 후속 한 개의 조건만 확인합니다.
    if (fresh) for (const key of (item.reset_fields || [])) delete this.state.confirmed[key]; // 이 후속에 실제 새로 필요한 관찰만 다시 받습니다.
    const scenario = this._scenario(); // 후속 질문의 고정 정의입니다.
    if (!this._compatible(item.when)) return this._set("transition_not_applicable", "현재 확인한 상태에서는 이 후속 조치를 적용하지 않습니다.", [{id:"CURRENT",label:"현재 조건에 맞는 안내 확인",run:()=>this._resolve()},{id:"FOLLOWUPS",label:"다른 후속 안내 선택",run:()=>this._resolveNext()}].concat(this._common())); // 충족하지 않은 조건의 조치를 실행하지 않습니다.
    const missing = scenario.fields.find(field => this._value(field.id) === undefined && Object.hasOwn(item.when || {},field.id)); // 선택한 조치에만 필요한 누락 조건입니다.
    if (missing && this._reuseKnownOS(missing)) return this._confirmEdge(item,false); // 후속 조치의 OS 선행 조건도 같은 확인값을 재사용합니다.
    if (missing) return this._ask(missing,()=>this._confirmEdge(item,false)); // 같은 관찰을 질문마다 초기화하지 않습니다.
    if (!this._complete(item.when)) return this._consult("followup_condition_definition_incomplete",{reference:item}); // 불완전한 실행 계약을 임의 통과시키지 않습니다.
    return this._openReference(item); // 선행 조건이 모두 확인된 뒤에만 다음 안내를 표시합니다.
  }
  _openReference(item) { // 원문의 큰 참조 절을 실제 고객 문의 목록으로 연결합니다.
    const carried = {...item.target_entry_facts}; // 선택한 후속 문의에 명시된 목적을 전달합니다.
    const derivations = []; // 실제 고객 선택에서 재사용한 근거를 기록합니다.
    for (const relation of (item.carry_facts || [])) { // 작성자가 원문으로 확인한 동일 관찰 대응만 확인합니다.
      const from = this.state.confirmed[relation.from]; // 고객이 실제로 확인한 원래 값입니다.
      if (from && this._same(from.value, relation.from_value)) {carried[relation.to] = copy(relation.to_value); derivations.push({target:relation.to,from:relation.from,confirmed_value:copy(from.value),source_pages:relation.source_pages,relation:relation.relation});} // 정확한 고정값 동치만 재사용합니다.
    }
    const begin = id => {this._begin(id,true,carried); for (const relation of derivations) if (this.state.confirmed[relation.target]) this.state.confirmed[relation.target].derived_from = copy(relation);}; // 단순 추측과 실제 관찰 재사용을 구분해 기록합니다.
    const ids = item.target_scenario_id ? [item.target_scenario_id] : (item.target_scenario_ids || []); // 직접 검토한 대상 목록만 사용합니다.
    if (ids.length === 1) return begin(ids[0]); // 한 가지 후속이면 조건을 재사용해 이동합니다.
    if (ids.length > 1) return this._set("reference_topics", item.label + " — 필요한 세부 안내를 선택해 주세요.", ids.map(id => this.catalog.scenarios.find(scenario => scenario.id === id)).filter(Boolean).map(scenario => ({id:"REFERENCE:" + scenario.id, label:scenario.title, run:() => begin(scenario.id)})).concat(this._common())); // 큰 절의 여러 유효 문의를 임의로 하나로 줄이지 않습니다.
    return this._consult("source_reference_requires_further_verification", {reference:item}); // 실제 대상이 없는 참조를 완료로 숨기지 않습니다.
  }
  _consult(reason, detail = {}) { // 범위 밖 문의에 즉시 상담사 의사를 확인합니다.
    const job = {id: this.sessionId + ":REVIEW:" + this.jobs.length, reason, detail: copy(detail), current_scenario: this.state.currentScenario, current_case: this.state.currentCase, confirmed: copy(this.state.confirmed), history_length: this.events.length, customer_generation_calls: 0, internal_model_calls: 0, model_transition_boundary: reason !== "policy_handoff", internal_status: reason === "policy_handoff" ? "known_approved_policy_handoff_recorded_no_model_needed" : "pending_human_review_no_model_calls", consent: null}; // 실제 전환 이유만 기록합니다.
    this.jobs.push(job); // 이 작업에서는 HF를 호출하지 않습니다.
    this._set("consult", "해당 문의는 상담사 확인이 필요합니다. 상담사 연결하시겠습니까?", [{id: "CONSENT:YES", label: "예", run: () => {job.consent = true; this._consultDone(job);}}, {id: "CONSENT:NO", label: "아니오", run: () => {job.consent = false; this._consultDone(job);}}], {text: "준비된 안내로 해결하기 어려운 문의입니다. 상담사 확인이 필요합니다.", source_pages: detail.source_pages || [], generated: false}, {reason}); // 기록 완료나 모델 처리를 기다리지 않습니다.
  }
  _consultDone(job) { // 상담사 연결 의사와 실제 구현 범위를 구분합니다.
    this._set("consult_done", "연결 의사를 기록했어요.", this._common(), {text: job.consent ? "상담사 연결을 원한다고 기록했습니다. 실제 상담사 연결 기능은 아직 구현되어 있지 않습니다." : "상담사 연결을 원하지 않는다고 기록했습니다. 내부 검토 기록은 유지됩니다.", source_pages: [], generated: false}); // 아니오 선택도 기록을 지우지 않습니다.
  }
  _end() { // 고객이 선택한 종료입니다.
    this._set("end", "안내를 종료했어요.", []); // 실제 해결과 단순 종료를 구분합니다.
  }
  _record(request) { // 실제 고객 화면의 검증 원형을 보관합니다.
    this.events.push({ordinal: this.events.length + 1, request: copy(request), response: copy(this.screen), confirmed: copy(this.state.confirmed), current_scenario: this.state.currentScenario, current_case: this.state.currentCase, customer_generation_calls: 0, internal_model_calls: 0}); // 숨은 조건 주입 없이 화면 경로를 남깁니다.
  }
  getScreen() { // 고객이 현재 볼 수 있는 화면을 읽습니다.
    return copy(this.screen); // 내부 동작 함수를 노출하지 않습니다.
  }
  choose(choiceId, screenId) { // 현재 표시된 선택만 받는 고객 진입점입니다.
    const started = performance.now(); // 실제 선택 한 번의 CPU 처리 시간을 측정합니다.
    if (screenId !== this.screen.id) throw new Error("stale_screen"); // 과거 화면의 선택을 잘못 누적하지 않습니다.
    const handler = this.handlers.get(choiceId); // 실제 제공된 항목인지 확인합니다.
    if (!handler) throw new Error("choice_not_provided"); // 임의 조건값을 직접 넣지 못하게 합니다.
    const request = {screen_id: this.screen.id, choice_id: choiceId, provided_screen: copy(this.screen)}; // 선택 당시 전체 화면을 보관합니다.
    this.state.revision += 1; // 실제 고객 선택 회차를 증가시킵니다.
    handler(); // 고정 선택에 연결된 동작만 수행합니다.
    this._record(request); // 실제 다음 화면과 누적값을 남깁니다.
    const returned = this.getScreen(); // 실제 반환할 화면을 복사합니다.
    this.events[this.events.length-1].elapsed_seconds = (performance.now() - started) / 1000; // 고객 판단·기기 수행·네트워크 시간을 제외한 실제 처리값입니다.
    return returned; // 고객에게 즉시 결과를 반환합니다.
  }
  exportSession() { // 실제 고객 방문 기록을 회수합니다.
    return {artifact_version: "v1", catalog_version: this.catalog.artifact_version, session_id: this.sessionId, state: copy(this.state), events: copy(this.events), review_jobs: copy(this.jobs), model_calls: 0}; // 모델 미호출을 실제 계수와 함께 기록합니다.
  }
}
if (typeof module !== "undefined") module.exports = {SourceChoiceService,CLIENT_CONTEXT_CONTRACT,OS_FACT_REUSE_CONTRACT}; // CPU·브라우저 검수가 같은 OS 재사용 계약을 확인하도록 공개합니다.
if (typeof window !== "undefined") window.SourceChoiceService = SourceChoiceService; // 로컬 고객 화면에 같은 엔진을 연결합니다.
