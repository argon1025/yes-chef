<div align="center">
  <img src="packages/view/public/chef.svg" alt="yes-chef 로고" width="88" />
  <h1>yes-chef</h1>
  <p>
    Claude Code와 Codex를 위한 로컬 워크플로 엔진입니다.<br />
    워크플로를 정의하고 여러 작업을 동시에 실행·관리할 수 있습니다.
  </p>
  <p>
    <a href="#주요-기능">주요 기능</a> ·
    <a href="#빠른-시작">빠른 시작</a> ·
    <a href="#문서">문서</a>
  </p>
  <p><a href="README.md">English</a> · <a href="README.ko.md">한국어</a></p>
</div>

![릴리스 노트 초안에 CSV 내보내기 안내를 요청하고 수정본을 검토하는 예시](docs/assets/readme/hero.gif)

## 주요 기능

<details>
<summary><strong>워크플로 정의</strong> · 실행 순서, 분기, 반복</summary>

어시스턴트와 대화하거나 편집기에서 노드를 연결해 워크플로를 만들 수 있습니다.

![어시스턴트가 생성한 릴리스 노트 작성 워크플로](docs/assets/readme/assistant.gif)

![검토 후 반복할 구간과 최종 결과의 필수 필드 설정](docs/assets/readme/editor.gif)

</details>

<details>
<summary><strong>작업 관리</strong> · 동시 실행, 재실행, 종료</summary>

여러 PR을 동시에 리뷰할 수 있습니다. 사이드바에서 응답이 필요한 작업이나 실행 중·대기 중인 작업을 바로 열 수 있습니다.

**히스토리**에는 작업 결과와 종료 시각, 소요 시간이 표시됩니다. 에이전트가 사용량을 제공하면 오른쪽에 작업별 토큰 합계가 표시됩니다. `12.3k`는 약 12,300개입니다.

![같은 워크플로에서 동시에 진행 중인 PR 세 건의 현재 단계](docs/assets/readme/workflow-tasks.png)

![PR별 진행 상황과 단계별 대화, 완료된 작업의 테스트 결과](docs/assets/readme/workflow-live.gif)

</details>

<details>
<summary><strong>대시보드</strong> · 진행 상황과 실행 이력</summary>

진행 중인 작업과 확인 요청을 한곳에서 보고, 실행 결과를 날짜·워크플로·상태별로 조회할 수 있습니다.

![실행 중인 작업과 확인 요청, 최근 결과를 모은 대시보드](docs/assets/readme/dashboard.png)

![날짜별 작업 수와 PR 리뷰 워크플로의 실패 내역](docs/assets/readme/activity.gif)

</details>

<details>
<summary><strong>에이전트</strong> · 역할 분담과 세션 재사용</summary>

Claude가 구현하고 Codex가 리뷰한 뒤, Claude가 구현 세션을 이어서 코드를 수정할 수 있습니다.

![Codex의 리뷰를 반영할 때 Claude의 구현 세션을 재사용하는 설정](docs/assets/readme/session-reuse.gif)

</details>

<details>
<summary><strong>트리거</strong> · 직접 입력, 목록 선택, Cron, CLI</summary>

워크플로 하나에 여러 트리거를 추가할 수 있습니다. 각 트리거는 한 가지 실행 방식을 사용합니다. **바로 실행**에는 직접 입력과 목록 선택만 노드 이름과 함께 표시됩니다.

Cron 노드에서 마지막 실행과 다음 실행을 확인할 수 있습니다. 기록에 마우스를 올리면 작업 생성 건수나 실패 사유가 보입니다. 다음 예약만 건너뛰거나 지정한 기간 동안 자동 실행을 중단할 수 있습니다. 직접 재개할 때까지 일시정지도 가능합니다.

목록을 조회하는 Cron은 기본적으로 첫 조회 이후 새 항목만 처리합니다. 중복 여부는 트리거별로 판단합니다. 일시정지 중에는 새 목록을 조회하지 않습니다. 이미 시작한 조회는 계속됩니다.

워크플로에 검증 오류가 있으면 모든 트리거의 새 실행과 목록 조회가 중단됩니다. 경고만 있으면 실행할 수 있습니다. 오류 화면에서 워크플로 어시스턴트에 보낼 수정 요청 초안을 열 수 있습니다.

![변경 목록 파일을 첨부한 릴리스 노트 작성 요청](docs/assets/readme/attachments.gif)

![목록에서 검색한 파일 두 개를 작업 하나로 묶는 예시](docs/assets/readme/trigger-list.gif)

</details>

<details>
<summary><strong>알림과 대화</strong> · 질문과 도구 사용 요청</summary>

에이전트의 질문과 도구 사용 요청을 알림으로 받고 작업 대화에서 답할 수 있습니다.

![알림으로 받은 테스트 범위 질문과 답변 후 이어진 작업](docs/assets/readme/task-question.gif)

</details>

<details>
<summary><strong>결과 검토</strong> · 수정 요청과 결과 구성</summary>

텍스트나 이미지에 수정 의견을 남기고 여러 회차의 결과를 조합해 최종본을 만들 수 있습니다.

![포스터 제목과 마감 시각에 남긴 수정 요청](docs/assets/readme/task-review.gif)

![2회차 포스터와 소개 문구, 1회차 커버로 구성한 게시물](docs/assets/readme/result-compose.gif)

</details>

<details>
<summary><strong>플러그인</strong> · Slack과 Telegram 연동</summary>

Telegram 봇으로 질문을 보내고 사용자의 답변을 다음 단계에 전달할 수 있습니다.

![Telegram 플러그인의 질문 노드와 입력·출력 항목](docs/assets/readme/plugin-telegram.gif)

</details>

## 빠른 시작

> [!WARNING]
> 베타 버전에서는 하위 호환성을 보장하지 않습니다. 업데이트 시 이전 버전에서 만든 워크플로의 지원이 중단될 수 있습니다.

사용할 에이전트 CLI(`claude` 또는 `codex`)를 설치하고 로그인하세요.

- **macOS** [최신 릴리스](https://github.com/argon1025/yes-chef/releases/latest)에서 Mac에 맞는 DMG를 받아 앱을 응용 프로그램 폴더로 옮기세요.
- **소스 실행** Node.js 24 이상과 pnpm 10.16 이상을 설치하고 아래 명령을 실행하세요.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

앱이나 [개발 서버](http://127.0.0.1:5173)를 여세요. 처음에는 대시보드의 **어시스턴트와 만들기**를, 이미 워크플로가 있다면 왼쪽 메뉴의 **워크플로 어시스턴트**를 누르세요.

> 제품 업데이트용 워크플로를 만들어 줘. 내가 보낸 변경 목록으로 릴리스 노트를 작성하고, 승인할 때까지 수정 요청을 반영해 줘. 승인한 초안을 최종 결과로 남겨 줘.

어시스턴트나 작업 에이전트가 번호 목록으로 선택지를 제시하면 답을 골라 보낼 수 있습니다. 도구 호출이나 상태 변경 묶음을 펼치면 개별 기록이 보입니다. **답변 복사**를 누르면 Markdown 원문이 복사됩니다.

어시스턴트 대화, 워크플로의 에이전트 노드와 목록 조회에서 모델이 지원하는 **추론 강도**를 선택할 수 있습니다. **기본값**을 선택하면 Yes Chef가 `effort`를 생략하고 에이전트 CLI의 설정을 따릅니다. 대화 중 변경한 강도는 다음 실행부터 적용됩니다. 워크플로 JSON에는 `yes-chef agents`의 `models[].efforts`에 있는 값을 쓰거나 `effort`를 생략하세요.

Codex가 MCP 도구 호출 승인을 요청하면 어시스턴트 대화나 작업 화면에서 도구와 인자를 확인하고 **허용** 또는 **거절**을 선택하세요. 선택은 해당 호출에만 적용됩니다. 사용자 응답을 받을 수 없는 목록 조회에서는 승인 요청을 거절합니다.

대화에 포함된 Mermaid 코드는 다이어그램으로 표시됩니다. 단계 유형이 지정된 워크플로는 편집기와 같은 노드 카드와 색상을 사용합니다. **코드 복사** 옆의 **원문 보기**와 **다이어그램 보기**로 화면을 전환할 수 있습니다. 어느 화면에서든 **코드 복사**를 누르면 Mermaid 원문이 복사됩니다.

`yes-chef help workflow`에서 승인과 수정 반복, 자료 준비와 발송 분리, 조건 분기, 항목별 처리와 일괄 요약 예제를 볼 수 있습니다.

> [!WARNING]
> 기본 설정에서는 에이전트가 승인 없이 명령을 실행하고 파일을 변경할 수 있습니다. Codex는 샌드박스도 해제합니다. 실행 전 **실행 설정 → 권한 및 세션**을 확인하세요.

<details>
<summary>설치와 사용 시 주의사항</summary>

- **macOS** Apple 개발자 인증서 서명과 공증을 거치지 않아 실행이 차단될 수 있습니다. [Apple 안내](https://support.apple.com/ko-kr/guide/mac-help/mh40616/mac)를 확인하세요.
- **알림** 창마다 최근 100건을 메모리에 보관합니다. 창을 새로고침하거나 닫으면 목록이 비워집니다. 데스크톱 앱은 운영체제가 지원하는 경우 시스템 알림도 요청합니다.
- **첨부 파일** 직접 입력, 어시스턴트 대화, 작업 메시지에 요청당 총 50MB까지 첨부할 수 있습니다. 작업이나 대화를 삭제하면 첨부 파일도 함께 삭제됩니다.
- **에이전트** CLI는 `PATH`에 있어야 합니다. Claude는 [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview)를 사용하며 [Anthropic 이용 조건](https://code.claude.com/docs/en/legal-and-compliance)이 적용됩니다. Codex CLI는 App Server와 동적 도구를 지원해야 합니다.
- **사용량**은 예약 실행을 포함해 CLI 계정의 구독 한도나 API 요금에 반영됩니다. 에이전트가 제공하는 남은 한도는 하단 바에 표시됩니다.
- **플러그인**은 사용자 권한으로 실행됩니다. 신뢰하는 플러그인만 설치하세요.
- **로컬 API**는 인증 없이 `127.0.0.1`에서 요청을 받습니다. 소스에서 실행하면 프로필 시크릿을 평문으로 저장합니다.

</details>

## 문서

[개발 가이드](AGENT.md) · [데스크톱 빌드](packages/desktop/README.md) · [플러그인 스토어](https://github.com/argon1025/yes-chef-plugins)

[MIT 라이선스](LICENSE) · [외부 라이선스 및 이용 약관](THIRD_PARTY_NOTICES.md)
