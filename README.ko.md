<div align="center">
  <img src="packages/view/public/chef.svg" alt="yes-chef 로고" width="88" />
  <h1>yes-chef</h1>
  <p>
    프로젝트와 워크트리의 바다에서 에이전트 찾기는 이제 그만.<br />
    이슈·PR·메시지 한 건이 주문서가 되고, 에이전트는 레시피대로 요리합니다.<br />
    애매하면 멈춰서 묻습니다. <em>“셰프, 제가 소금을 좀 많이 넣은 것 같습니다.”</em>
  </p>
  <p>
    <a href="#주요-기능">주요 기능</a> ·
    <a href="#빠른-시작">빠른 시작</a> ·
    <a href="#문서">문서</a>
  </p>
  <p><a href="README.md">English</a> · <a href="README.ko.md">한국어</a></p>
</div>

yes-chef는 여러 에이전트의 작업을 한곳에서 관리하는 **로컬 워크플로 엔진**입니다.

![대시보드에서 릴리스 노트를 열고 문장을 선택해 CSV 내보내기 안내를 요청한 뒤, 2회차 수정본으로 검토를 마치는 과정](docs/assets/readme/hero.gif)

## 주요 기능

<details>
<summary><strong>대시보드</strong> · 진행 상황과 승인 요청 확인</summary>

![답변과 도구 사용 승인을 기다리는 작업, 진행 중인 작업, 워크플로별 최근 결과가 보이는 대시보드](docs/assets/readme/dashboard.png)

![노드와 작업명으로 검색하고 PR별 진행 상태를 확인하는 작업 목록](docs/assets/readme/workflow-tasks.png)

</details>

<details>
<summary><strong>작업 대화</strong> · 질문에 답하고 도구 사용 승인</summary>

![테스트할 파일 형식으로 CSV와 PDF를 선택해 답변하자 에이전트가 작업을 이어가는 모습](docs/assets/readme/task-question.gif)

![보고서 내보내기 요청이 API, 캐시, 스토리지를 거치는 네 단계를 재생하는 모습](docs/assets/readme/a2ui-flow.gif)

</details>

<details>
<summary><strong>회차 검토</strong> · 문구나 이미지에 수정 요청</summary>

피드백을 보내면 지정한 구간을 다시 실행합니다. 검토를 마치면 마지막 회차의 결과를 넘깁니다.

![포스터의 제목 영역과 마감 시각에 각각 코멘트를 달고, 핀에 커서를 올려 수정 요청을 확인하는 모습](docs/assets/readme/task-review.gif)

</details>

<details>
<summary><strong>결과 구성</strong> · 여러 노드와 회차의 결과 조합</summary>

문구와 파일을 골라 지정한 형식으로 묶습니다. 회차 검토 없이도 여러 노드의 결과를 조합할 수 있습니다.

![2회차 포스터와 1회차 커버를 서로 다른 노드에서 고르고, 2회차 소개 문구를 더해 게시물 하나로 확정하는 과정](docs/assets/readme/result-compose.gif)

</details>

<details>
<summary><strong>워크플로</strong> · 대화로 만들거나 직접 편집</summary>

![도우미에게 릴리스 노트 작성을 요청하고 생성된 워크플로를 그래프에서 확인하는 과정](docs/assets/readme/assistant.gif)

![회차 검토에서 릴리스 노트 작성 단계의 세션을 재사용하고, 결과 구성에서 releaseNotes를 필수 텍스트 필드로 지정하는 과정](docs/assets/readme/editor.gif)

</details>

<details>
<summary><strong>파일 첨부</strong> · 파일 선택, 드래그 앤 드롭, 이미지 붙여넣기</summary>

도우미 대화, 실행 중인 에이전트에게 보내는 메시지, 작업 직접 입력 창에 파일을 선택하거나 끌어다 놓아 첨부하고, 이미지를 붙여넣을 수 있습니다. 한 번에 합계 50MB까지 보낼 수 있으며, 대화나 작업을 삭제하면 첨부 파일도 함께 삭제합니다.

</details>

<details>
<summary><strong>에이전트 협업</strong> · 역할 분담과 세션 재사용</summary>

![한 PR이 답변을 기다리는 동안 다른 PR이 코드 리뷰에서 테스트 검토 단계로 넘어가는 그래프](docs/assets/readme/workflow-live.gif)

![별도 세션에서 리뷰를 마친 뒤 수정 노드가 구현 노드의 세션을 이어 쓰도록 설정하는 과정](docs/assets/readme/session-reuse.gif)

</details>

<details>
<summary><strong>트리거</strong> · 목록 선택, 예약 실행, CLI 호출</summary>

![폴더 목록을 새로고침하고 export로 검색한 파일 두 개를 선택해 작업 하나를 만드는 과정](docs/assets/readme/trigger-list.gif)

</details>

<details>
<summary><strong>플러그인</strong> · Slack과 Telegram 연동</summary>

![공식 스토어에서 Telegram 설치를 확인한 뒤 설치된 플러그인의 노드 목록을 여는 과정](docs/assets/readme/plugin-telegram.gif)

</details>

## 빠른 시작

사용할 에이전트 CLI(`claude` 또는 `codex`)를 설치하고 로그인하세요.

- **macOS** [v0.0.4 베타](https://github.com/argon1025/yes-chef/releases/tag/v0.0.4)에서 Mac에 맞는 DMG를 받아 앱을 응용 프로그램 폴더로 옮기세요.
- **소스 실행** Node.js 24 이상과 pnpm 10.16 이상을 설치하고 아래 명령을 실행하세요.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

앱이나 [개발 서버](http://127.0.0.1:5173)의 대시보드에서 **도우미와 만들기**를 누르고 자동화할 일을 설명하세요.

> 릴리스 노트 초안을 작성하는 워크플로를 만들어 줘. 수정을 요청하면 초안을 고치고, 검토를 마치면 마지막 초안을 최종 결과로 남겨 줘.

> [!WARNING]
> 기본 설정에서는 에이전트가 승인 없이 명령을 실행하고 파일을 변경할 수 있습니다. Codex는 샌드박스도 해제합니다. 실행 전 **실행 설정 → 권한 및 세션**을 확인하세요.

<details>
<summary>설치와 사용 시 주의사항</summary>

- **업데이트** 이전 버전과 데이터 호환을 보장하지 않습니다. 열린 작업을 마치고 앱을 종료한 뒤 데이터 폴더(기본 `~/.yes-chef`)를 백업하세요.
- **macOS** Apple 개발자 인증서 서명과 공증을 거치지 않아 실행이 차단될 수 있습니다. [Apple 안내](https://support.apple.com/ko-kr/guide/mac-help/mh40616/mac)를 확인하세요.
- **에이전트** CLI는 `PATH`에 있어야 합니다. Claude는 [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview)를 사용하며 [Anthropic 이용 조건](https://code.claude.com/docs/en/legal-and-compliance)이 적용됩니다. Codex CLI는 App Server와 동적 도구를 지원해야 합니다.
- **사용량**은 예약 실행을 포함해 CLI 계정의 구독 한도나 API 요금에 반영됩니다.
- **플러그인**은 사용자 권한으로 실행됩니다. 신뢰하는 플러그인만 설치하세요.
- **로컬 API**는 인증 없이 `127.0.0.1`에서 요청을 받습니다. 소스에서 실행하면 프로필 시크릿을 평문으로 저장합니다.

</details>

## 문서

[개발 가이드](AGENT.md) · [데스크톱 빌드](packages/desktop/README.md) · [플러그인 스토어](https://github.com/argon1025/yes-chef-plugins)

[MIT 라이선스](LICENSE) · [외부 라이선스 및 이용 약관](THIRD_PARTY_NOTICES.md)
