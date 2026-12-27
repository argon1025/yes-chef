import { describe, expect, it } from 'vitest';
import { choiceList, choiceReply } from './choices';

describe('fallback for plain choice prompts', () => {
  it('accepts related questions in one response and keeps the surrounding Markdown', () => {
    const value = choiceList(
      [
        '## Weekly report',
        '',
        'Which model?',
        '- Fast (recommended)',
        '- Thorough',
        '',
        'Which scope?',
        '- Mine',
        '- All',
        '',
        'Nothing has been saved.',
      ].join('\n'),
    )!;
    expect(value.before).toBe('## Weekly report');
    expect(value.after).toBe('Nothing has been saved.');
    expect(value.questions.map((q) => q.question)).toEqual([
      'Which model?',
      'Which scope?',
    ]);
    expect(choiceReply(value.questions, [['Thorough'], ['All']])).toBe(
      'Thorough\nAll',
    );
  });

  it('keeps an open question next to the choices without turning a paragraph into a form', () => {
    const question = '새 채널 ID는 무엇인가요? 이름도 입력할 수 있습니다.';
    expect(choiceList(question)).toBeUndefined();
    const value = choiceList(
      question + '\n\n권한을 어떻게 할까요?\n- 읽기\n- 쓰기',
    )!;
    expect(value.questions).toMatchObject([
      { question, options: [], allowCustom: true },
      { question: '권한을 어떻게 할까요?', allowCustom: true },
    ]);
    expect(choiceReply(value.questions, [['CTEST4567'], ['읽기']])).toBe(
      'CTEST4567\n읽기',
    );
  });

  it('keeps a separate list of notes after the numbered choices', () => {
    const notes =
      '- **Recommendation** Use the first model for speed.\n- **Permissions** Read only.';
    const value = choiceList(
      'Which model?\n\n1. Fast\n\n2. Thorough\n\n' + notes,
    )!;

    expect(value.questions[0]?.options.map((option) => option.label)).toEqual([
      'Fast',
      'Thorough',
    ]);
    expect(value.after).toBe(notes);
  });

  it('keeps the approver choice between the channel and save questions', () => {
    const value = choiceList(
      [
        '어느 채널에서 사용할까요? 채널 ID를 알려주세요.',
        '',
        '승인할 수 있는 사람은 누구인가요?',
        '- **팀원 모두** (`QA` 그룹 추천)',
        '- 요청자만',
        '',
        '어떤 방식으로 저장할까요?',
        '- 새로 저장',
        '- 기존 항목 변경',
      ].join('\n'),
    );
    expect(value?.questions.map((q) => q.options.length)).toEqual([0, 2, 2]);
    expect(value?.questions[1]?.options[0]?.label).toBe(
      '팀원 모두 (QA 그룹 추천)',
    );
    expect(value?.source).toContain('**팀원 모두**');
  });

  it('recognizes localized answer keys even after a fenced diagram', () => {
    const value = choiceList(
      [
        '```',
        '초안 → 검토 → 확정',
        '```',
        '**A. 모델**',
        '',
        '1. (추천) 기본 모델',
        '   - 응답이 빠릅니다.',
        '2. 고급 모델',
        '',
        '**B. 수집 범위**',
        '',
        '1. 전체',
        '2. 본인만',
        '',
        '`A1, B1`처럼 답해 주세요.',
      ].join('\r\n'),
    )!;
    expect(value.questions[0]).toMatchObject({ header: 'A', question: '모델' });
    expect(value.questions[0]!.options[0]?.description).toBe(
      '응답이 빠릅니다.',
    );
    expect(choiceReply(value.questions, [['고급 모델'], ['우리 팀']])).toBe(
      'A2. 고급 모델\nB. 우리 팀',
    );
    expect(choiceReply(value.questions, [['고급 모델'], ['전체']])).toBe(
      'A2. 고급 모델\nB1. 전체',
    );
  });

  it.each([
    ['### **Which scope?**', 'Which scope?'],
    ['Please select one:', 'Please select one:'],
    ['보고 범위를 골라 주세요.', '보고 범위를 골라 주세요.'],
    ['What format do you prefer?', 'What format do you prefer?'],
    ['**보고 범위를 어디까지 할까요?**', '보고 범위를 어디까지 할까요?'],
    ['어떤 형식을 원하시나요?', '어떤 형식을 원하시나요?'],
    [
      '**테스트를 진행할까요?** 작업 한 건이 생성됩니다.',
      '테스트를 진행할까요? 작업 한 건이 생성됩니다.',
    ],
  ])('uses just the question as the label for %s', (heading, expected) => {
    const value = choiceList(heading + '\n- A\n- B');
    expect(value?.questions[0]?.question).toBe(expected);
  });

  it.each([
    'Summary\n- Done\n- Skipped',
    '## What changed?\n- Scheduling was added.\n- Dead links were removed.',
    '**검증에서 발견한 문제는 무엇인가요?**\n- 노드 누락\n- 입력 누락',
    'Which options? Select all that apply.\n- A\n- B',
    '어떤 항목을 포함할까요? (복수 선택)\n- A\n- B',
    '```\nWhich mode?\n- A\n- B\n```',
    'Which mode?\n- Only one',
    'Which mode?\n- A\n- A',
    'Which mode?\n- [ ] A\n- [ ] B',
    'Which mode?\n1. A\n3. B',
    'Which mode?\n1. A\n2. B\n- C',
    '**A. First**\n1. A\n2. B\n**B. Last**\n1. C\n2. D',
    'Which mode?\n- A\n- B\n\nDetails\n\nWhich time?\n- AM\n- PM',
  ])(
    'keeps ambiguous, partial and non-question lists as Markdown (%s)',
    (text) => {
      expect(choiceList(text)).toBeUndefined();
    },
  );
});
