import type { DefaultLanguage, Language, Notification } from '@yes-chef/core/api';
import { PRODUCT_NAME } from './app-info.js';

const ko = {
  notification: {
    assistant: '워크플로 어시스턴트',
    update: (version: string) => `새 버전 ${version}을 사용할 수 있습니다.`,
    tool: '도구',
    question: '답변을 기다립니다.',
    review: '결과를 확인하고 진행하세요.',
    approval: (tool: string) => `${tool} 사용 승인을 기다립니다.`,
    error: '오류로 멈췄습니다. 앱에서 원인을 확인하세요.',
    undeclared: '완료나 질문을 알리지 않고 멈췄습니다.',
    done: '답변을 마쳤습니다.',
  },
  menu: {
    about: `${PRODUCT_NAME}에 관하여`,
    services: '서비스',
    hide: `${PRODUCT_NAME} 가리기`,
    hideOthers: '기타 가리기',
    unhide: '모두 보기',
    quit: `${PRODUCT_NAME} 종료`,
    file: '파일',
    edit: '편집',
    undo: '실행 취소',
    redo: '실행 복귀',
    cut: '오려두기',
    copy: '복사하기',
    paste: '붙여넣기',
    pasteAndMatchStyle: '붙여넣고 스타일 일치시키기',
    delete: '삭제',
    selectAll: '모두 선택',
    view: '보기',
    reload: '새로 고침',
    forceReload: '강제 새로 고침',
    toggleDevTools: '개발자 도구',
    resetZoom: '실제 크기',
    zoomIn: '확대',
    zoomOut: '축소',
    togglefullscreen: '전체 화면 켜기/끄기',
    window: 'Windows',
    minimize: '최소화',
    zoom: '확대/축소',
    close: '닫기',
    front: '모두 앞으로 가져오기',
  },
  close: {
    message: (count: number) => `진행 중인 작업 ${count}개가 일시정지됩니다.`,
    detail:
      '앱을 다시 열고 작업 대화에서 ‘작업 재개’를 누르세요. 저장된 진행 정보가 없으면 노드를 처음부터 실행합니다. 지금 종료할까요?',
    quit: '종료',
    cancel: '취소',
  },
  startFailed: `${PRODUCT_NAME}를 켜지 못했습니다`,
};

export type Texts = typeof ko;
export type MenuTexts = Texts['menu'];

const en: Texts = {
  notification: {
    assistant: 'Workflow assistant',
    update: (version: string) => `Version ${version} is available.`,
    tool: 'a tool',
    question: 'Waiting for your answer.',
    review: 'Check the result and continue.',
    approval: (tool: string) => `Waiting for approval to use ${tool}.`,
    error: 'Stopped with an error. Open the app for details.',
    undeclared: 'Stopped without declaring done or a question.',
    done: 'Finished replying.',
  },
  menu: {
    about: `About ${PRODUCT_NAME}`,
    services: 'Services',
    hide: `Hide ${PRODUCT_NAME}`,
    hideOthers: 'Hide Others',
    unhide: 'Show All',
    quit: `Quit ${PRODUCT_NAME}`,
    file: 'File',
    edit: 'Edit',
    undo: 'Undo',
    redo: 'Redo',
    cut: 'Cut',
    copy: 'Copy',
    paste: 'Paste',
    pasteAndMatchStyle: 'Paste and Match Style',
    delete: 'Delete',
    selectAll: 'Select All',
    view: 'View',
    reload: 'Reload',
    forceReload: 'Force Reload',
    toggleDevTools: 'Developer Tools',
    resetZoom: 'Actual Size',
    zoomIn: 'Zoom In',
    zoomOut: 'Zoom Out',
    togglefullscreen: 'Toggle Full Screen',
    window: 'Window',
    minimize: 'Minimize',
    zoom: 'Zoom',
    close: 'Close',
    front: 'Bring All to Front',
  },
  close: {
    message: (count: number) => `${count} ${count === 1 ? 'task' : 'tasks'} in progress will be paused.`,
    detail:
      'Reopen the app and select Resume task in the task conversation. The node starts over if there is no saved progress. Quit now?',
    quit: 'Quit',
    cancel: 'Cancel',
  },
  startFailed: `${PRODUCT_NAME} could not start`,
};

const bundles: Record<Language, Texts> = { ko, en };
export function textsFor(language: Language): Texts {
  return bundles[language];
}

// Keep execution diagnostics inside the app. Plugin-authored notifications are shown verbatim.
export function notificationText(language: Language, notice: Notification) {
  if (notice.kind === 'node') return { title: notice.title, body: notice.body };
  const text = textsFor(language).notification;
  if (notice.kind === 'update') return { title: PRODUCT_NAME, body: text.update(notice.version) };
  const body = notice.kind === 'approval' ? text.approval(notice.tool ?? text.tool) : text[notice.kind];
  if (notice.chatId !== undefined) return { title: notice.chat, body: `${text.assistant} · ${body}` };
  const { task, workflowName, node } = notice;
  const named =
    workflowName &&
    task.startsWith(workflowName) &&
    (task.length === workflowName.length || /\s/.test(task[workflowName.length]!));
  return { title: named ? task : `[${workflowName}] ${task}`, body: node ? `${node} · ${body}` : body };
}

// Even if the engine fails to start, it still displays errors in the default language.
const fallback: DefaultLanguage = 'ko';

export function languageFromConfig(raw: string | null): Language {
  try {
    const config = JSON.parse(raw ?? 'null') as { language?: unknown } | null;
    const language = config?.language;
    if (typeof language === 'string' && Object.hasOwn(bundles, language)) return language as Language;
  } catch {
    // An error window should be able to open before the configuration file is recovered.
  }
  return fallback;
}
