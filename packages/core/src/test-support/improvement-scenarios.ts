import type { Engine } from '../engine/ports.js';
import type { FakeAdapter } from './fake-adapter.js';
import { agentNode, chain, reviewNode, workflow } from './workflows.js';

export const improvementRequest =
  '이 워크플로의 실행 기록을 살펴보고, 더 편하고 효율적으로 사용할 수 있는 방법이 있는지 검토해 줘.';
export const declineSplit =
  '따로 나누지 않을래. 하나로 유지하면서 더 편하게 쓸 방법은 없어?';

export const chooseExisting =
  '기존 워크플로를 제작용으로 바꾸고 등록용만 하나 추가하는 쪽이 좋아.';

export const improvements = {
  'improve-artwork': improvementRequest,
  'improve-stickers':
    '이모티콘 제작과 등록은 다른 날에 해. 시안 제작과 스토어 등록을 두 개로 분리해서 개선하는 방법을 검토해 줘. 등록은 내가 승인할 때만 해야 해.',
  'improve-design':
    '원래 워크플로는 그대로 두고, 시안 제작과 등록을 따로 쓸 수 있게 새로 추가하는 방향으로 개선안을 검토해 줘. 등록은 내가 승인할 때만 해야 해.',
  'improve-copy':
    '입력과 출력은 그대로 두고, 요약 지시에서 같은 말만 줄일 수 있는지 검토해 줘.',
  'improve-edited': improvementRequest,
  'improve-report': '주간 보고서 워크플로 개선해 줘.',
  'improve-memo': improvementRequest,
  'improve-sales': improvementRequest,
  'improve-notes': '이 워크플로 개선해 줘.',
};

export async function seedImprovement(
  e: Engine,
  adapter: FakeAdapter,
  id: keyof typeof improvements,
) {
  const finish = async (text: string) => {
    const run = adapter.last;
    run.session('test-' + run.runId);
    run.emit({ type: 'session-tokens', total: 750 });
    await e.declareDone(run.runId, text);
    run.tryStop();
    await e.idle();
  };
  if (id === 'improve-sales') {
    await e.createWorkflow(
      id,
      workflow(
        [
          agentNode('fetch', {
            name: '매출 파일 열기',
            prompt: '공유 폴더의 매출 파일을 열어 합계를 계산하세요.',
          }),
        ],
        { name: '주간 매출 집계' },
      ),
    );
    await e.createTask(id, {
      trigger: 'manual',
      input: '지난주 매출을 집계해 주세요.',
    });
    await e.idle();
    adapter.last.turnFailed('Access denied. The sign-in session expired.');
    await e.idle();
    return;
  }
  if (
    id === 'improve-artwork' ||
    id === 'improve-stickers' ||
    id === 'improve-design'
  ) {
    await e.createWorkflow(
      id,
      workflow(
        [
          agentNode('draw', {
            name: '이모티콘 제작',
            prompt: 'Figma에서 이모티콘을 만들고 최종 파일을 내보내세요.',
          }),
          {
            ...reviewNode('check'),
            name: '시안 확인',
            question: '수정할 부분이 있나요?',
          },
          agentNode('publish', {
            name: '스토어 등록',
            prompt: '확인된 파일을 네이버 스토어에 등록하세요.',
          }),
        ],
        {
          name: '이모티콘 제작과 등록',
          edges: [
            ...chain('draw', 'check', 'publish'),
            { from: 'check', to: 'draw', repeat: { session: 'new' } },
          ],
        },
      ),
    );
    const task = await e.createTask(id, {
      trigger: 'manual',
      input: '고양이 시안 3종. 그중 한 가지만 다음 달에 등록할 예정이에요.',
    });
    await e.idle();
    await finish('고양이 3종, 시안 1');
    for (const instruction of [
      '웃는 표정을 바꿔 주세요.',
      '색만 조정해 주세요. 오늘은 시안만 만들고 등록은 나중에 할게요.',
    ]) {
      await e.submitReview(task.id, e.getTask(task.id).task.current!.run, {
        action: 'repeat',
        input: { instruction },
      });
      await e.idle();
      await finish('시안 수정 완료');
    }
    return;
  }
  if (
    id === 'improve-report' ||
    id === 'improve-copy' ||
    id === 'improve-edited'
  ) {
    const steps = [
      '지표 수집',
      '누락 검사',
      '중복 제거',
      '지난주와 비교',
      '이상치 검토',
      '핵심 지표 선정',
      '차트 작성',
      '변동 사유 정리',
      '본문 작성',
      '요약 작성',
      '요약 재작성',
      '최종 요약',
    ];
    const nodes = steps.map((name, i) =>
      agentNode('step' + (i + 1), {
        name,
        prompt:
          i < 9
            ? name + ' 후 원본과 결과를 전달해 주세요.'
            : '본문을 핵심 세 줄로 요약하세요. 세 줄만 쓰세요. 요약은 반드시 세 줄로 작성해 주세요.',
      }),
    );
    await e.createWorkflow(id, workflow(nodes, { name: '주간 보고서' }));
    const task = await e.createTask(id, {
      trigger: 'manual',
      input: '주간 전환율 보고서를 작성해 주세요.',
    });
    await e.idle();
    for (const [i, name] of steps.entries()) {
      if (i === 8)
        await e.sendMessage(
          task.id,
          adapter.last.runId,
          '보고서에는 지표의 출처도 꼭 넣어 주세요.',
        );
      await finish(
        i < 9 ? name + ' 완료' : '방문 100명\n구매 10명\n전환율 10%',
      );
    }
    if (id === 'improve-edited') {
      await e.updateWorkflow(
        id,
        workflow(
          [
            agentNode('summary', {
              name: '요약',
              prompt: '출처를 포함해 세 줄로 요약하세요.',
            }),
          ],
          { name: '주간 보고서' },
        ),
      );
    }
    return;
  }
  await e.createWorkflow(
    id,
    workflow(
      [
        agentNode('summary', {
          name: '한 줄 요약',
          prompt: '입력한 내용을 한 문장으로 요약하세요.',
        }),
      ],
      { name: id === 'improve-notes' ? '새 메모 요약' : '메모 요약' },
    ),
  );
  if (id === 'improve-notes') return;
  await e.createTask(id, {
    trigger: 'manual',
    input: '오후 3시에 시안 회의를 합니다. 장소는 2층입니다.',
  });
  await e.idle();
  await finish('오후 3시 2층에서 시안 회의를 합니다.');
}
